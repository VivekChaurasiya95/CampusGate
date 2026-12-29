import asyncio
import json
import logging
from typing import List, Optional
from fastapi import WebSocket

from backend.core.config import settings

logger = logging.getLogger("campusgate.ws")

REDIS_EVENTS_CHANNEL = "campusgate:events"


class ConnectionManager:
    """Manages active WebSocket connections and cross-process Redis Pub/Sub broadcasting."""
    def __init__(self):
        self.active_connections: List[WebSocket] = []
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._pubsub_task: Optional[asyncio.Task] = None
        self._sync_redis = None
        self._redis_checked = False

    def _get_sync_redis(self):
        if self._redis_checked:
            return self._sync_redis
        self._redis_checked = True
        try:
            import redis
            client = redis.Redis.from_url(settings.REDIS_URL, decode_responses=True, socket_timeout=1.0)
            client.ping()
            self._sync_redis = client
            logger.info("Connected sync Redis publisher for WebSocket events.")
        except Exception as e:
            logger.debug(f"Redis Pub/Sub publisher unavailable ({e}). Using local broadcast only.")
            self._sync_redis = None
        return self._sync_redis

    def set_loop(self, loop: asyncio.AbstractEventLoop):
        self._loop = loop

    async def connect(self, websocket: WebSocket):
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            pass
        await websocket.accept()
        self.active_connections.append(websocket)
        logger.info(f"WebSocket client connected. Total clients: {len(self.active_connections)}")

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
            logger.info(f"WebSocket client disconnected. Total clients: {len(self.active_connections)}")

    async def broadcast(self, message: dict):
        """Broadcasts a JSON message to all connected clients."""
        payload = json.dumps(message)
        dead_connections = []
        for connection in self.active_connections:
            try:
                await connection.send_text(payload)
            except Exception as e:
                logger.warning(f"Error broadcasting to client: {e}")
                dead_connections.append(connection)

        for dead in dead_connections:
            self.disconnect(dead)

    def broadcast_sync(self, message: dict):
        """Thread-safe broadcast helper for background vision/stream threads."""
        if not self.active_connections or self._loop is None or self._loop.is_closed():
            return
        try:
            asyncio.run_coroutine_threadsafe(self.broadcast(message), self._loop)
        except Exception as e:
            logger.debug(f"Sync broadcast skipped: {e}")

    def publish_event(self, message: dict):
        """Publishes an event to Redis Pub/Sub (for cross-process workers) and falls back locally."""
        client = self._get_sync_redis()
        if client is not None:
            try:
                client.publish(REDIS_EVENTS_CHANNEL, json.dumps(message))
                return
            except Exception as e:
                logger.warning(f"Redis publish failed ({e}); falling back to local broadcast.")
        self.broadcast_sync(message)

    async def _redis_listener_loop(self):
        """Subscribes to Redis Pub/Sub in a background thread and forwards events to WebSockets."""
        import redis
        while True:
            pubsub = None
            client = None
            try:
                client = redis.Redis.from_url(settings.REDIS_URL, decode_responses=True, socket_timeout=5.0)
                client.ping()
                pubsub = client.pubsub(ignore_subscribe_messages=True)
                pubsub.subscribe(REDIS_EVENTS_CHANNEL)
                logger.info(f"Subscribed to Redis Pub/Sub channel '{REDIS_EVENTS_CHANNEL}'.")
                while True:
                    msg = await asyncio.to_thread(pubsub.get_message, timeout=1.0)
                    if msg and msg.get("type") == "message":
                        raw = msg.get("data")
                        if raw:
                            try:
                                payload = json.loads(raw)
                                await self.broadcast(payload)
                            except Exception as parse_err:
                                logger.warning(f"Invalid Redis event payload: {parse_err}")
                    await asyncio.sleep(0.05)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.debug(f"Redis Pub/Sub listener inactive ({e}); retrying in 10s.")
                await asyncio.sleep(10.0)
            finally:
                if pubsub is not None:
                    try:
                        pubsub.close()
                    except Exception:
                        pass
                if client is not None:
                    try:
                        client.close()
                    except Exception:
                        pass

    def start_redis_listener(self):
        if self._pubsub_task is None or self._pubsub_task.done():
            try:
                loop = asyncio.get_running_loop()
                self._pubsub_task = loop.create_task(self._redis_listener_loop())
            except RuntimeError:
                pass

    def stop_redis_listener(self):
        if self._pubsub_task is not None and not self._pubsub_task.done():
            self._pubsub_task.cancel()
            self._pubsub_task = None


ws_manager = ConnectionManager()
