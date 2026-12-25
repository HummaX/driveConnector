"""High-throughput Google Drive streaming accelerator with bounded RAM LRU cache."""

import asyncio
from collections import OrderedDict
import time
from typing import Any, AsyncIterator, Dict, Optional, Set, Tuple


class DriveStreamAccelerator:
    """Accelerates cloud Drive HTTP Range streaming via metadata caching, aligned
    4 MB block RAM caching, immediate first-byte streaming, and 4x parallel prefetch.
    """

    BLOCK_SIZE: int = 4 * 1024 * 1024
    MAX_CACHE_BYTES: int = 96 * 1024 * 1024
    META_TTL_SECONDS: float = 600.0
    READAHEAD_WORKERS: int = 4
    STREAM_YIELD_SIZE: int = 128 * 1024

    def __init__(
        self,
        *,
        block_size: int = BLOCK_SIZE,
        max_cache_bytes: int = MAX_CACHE_BYTES,
        meta_ttl_seconds: float = META_TTL_SECONDS,
        readahead_workers: int = READAHEAD_WORKERS,
        yield_size: int = STREAM_YIELD_SIZE,
    ) -> None:
        self.block_size = max(1, int(block_size))
        self.max_cache_bytes = max(self.block_size, int(max_cache_bytes))
        self.meta_ttl_seconds = max(1.0, float(meta_ttl_seconds))
        self.readahead_workers = max(1, int(readahead_workers))
        self.yield_size = max(1024, int(yield_size))

        self._meta_cache: OrderedDict[Tuple[int, str], Tuple[float, Any]] = OrderedDict()
        self._blocks: OrderedDict[Tuple[int, str, int], bytes] = OrderedDict()
        self._cache_bytes: int = 0

        # Scope async tasks & semaphores by running loop id so repeated test runs never collide.
        self._inflight: Dict[Tuple[int, int, str, int], asyncio.Task[bytes]] = {}
        self._semaphores: Dict[int, asyncio.Semaphore] = {}

        # Per video_id live fetch telemetry
        self._telemetry: Dict[str, Dict[str, Any]] = {}
        self._active_streams: Dict[str, int] = {}

    def clear(self) -> None:
        """Reset cached metadata, blocks, and telemetry (primarily for tests)."""
        for task in list(self._inflight.values()):
            if not task.done():
                task.cancel()
        self._inflight.clear()
        self._semaphores.clear()
        self._meta_cache.clear()
        self._blocks.clear()
        self._cache_bytes = 0
        self._telemetry.clear()
        self._active_streams.clear()

    def _get_sem(self) -> asyncio.Semaphore:
        loop_id = id(asyncio.get_running_loop())
        sem = self._semaphores.get(loop_id)
        if sem is None:
            sem = asyncio.Semaphore(self.readahead_workers)
            self._semaphores[loop_id] = sem
        return sem

    def _cached_bytes_for_file(self, prov_id: int, file_id: str) -> int:
        return sum(
            len(data)
            for (p_id, f_id, _idx), data in self._blocks.items()
            if p_id == prov_id and f_id == file_id
        )

    def _store_block(self, prov_id: int, file_id: str, block_idx: int, data: bytes) -> None:
        if not data:
            return
        key = (prov_id, file_id, block_idx)
        old = self._blocks.pop(key, None)
        if old is not None:
            self._cache_bytes -= len(old)
        self._blocks[key] = data
        self._blocks.move_to_end(key)
        self._cache_bytes += len(data)
        while self._cache_bytes > self.max_cache_bytes and len(self._blocks) > 1:
            _ev_key, ev_data = self._blocks.popitem(last=False)
            self._cache_bytes -= len(ev_data)

    def _get_block(self, prov_id: int, file_id: str, block_idx: int) -> Optional[bytes]:
        key = (prov_id, file_id, block_idx)
        data = self._blocks.get(key)
        if data is not None:
            self._blocks.move_to_end(key)
        return data

    @staticmethod
    def _provider_key(provider: Any) -> int:
        # Attach a monotonic unique integer ID to each provider instance to avoid id() address-reuse collisions
        key = getattr(provider, "_dc_cache_uid", None)
        if key is None:
            key = time.monotonic_ns() ^ (id(provider) & 0xFFFF)
            try:
                setattr(provider, "_dc_cache_uid", key)
            except Exception:
                return id(provider)
        return int(key)

    def is_range_cached(self, provider: Any, file_id: str, start: int) -> bool:
        """Return True if the starting aligned block is already warm in RAM cache."""
        block_idx = max(0, int(start)) // self.block_size
        return (self._provider_key(provider), file_id, block_idx) in self._blocks

    async def get_metadata_cached(self, provider: Any, file_id: str) -> Any:
        """Fetch file metadata with 10-minute per-(provider, file_id) TTL cache."""
        key = (self._provider_key(provider), file_id)
        now = time.monotonic()
        cached = self._meta_cache.get(key)
        if cached is not None:
            expires_at, meta = cached
            if now < expires_at:
                self._meta_cache.move_to_end(key)
                return meta
            self._meta_cache.pop(key, None)

        meta = await provider.get_metadata(file_id)
        self._meta_cache[key] = (now + self.meta_ttl_seconds, meta)
        self._meta_cache.move_to_end(key)
        while len(self._meta_cache) > 512:
            self._meta_cache.popitem(last=False)
        return meta

    def _touch_telemetry(
        self,
        video_id: Optional[str],
        *,
        file_size: int = 0,
        prov_id: Optional[int] = None,
        file_id: Optional[str] = None,
        delta_bytes: int = 0,
        dt: float = 0.0,
        fetching: Optional[bool] = None,
    ) -> None:
        if not video_id:
            return
        now = time.monotonic()
        entry = self._telemetry.get(video_id)
        if entry is None:
            entry = {
                "video_id": video_id,
                "fetching": False,
                "speed_bytes_sec": 0,
                "speed_mbs": 0.0,
                "cached_bytes": 0,
                "total_bytes": int(file_size or 0),
                "active_workers": 0,
                "updated_at": now,
            }
            self._telemetry[video_id] = entry
            if len(self._telemetry) > 128:
                oldest_vid = min(self._telemetry, key=lambda k: float(self._telemetry[k].get("updated_at") or 0.0))
                if oldest_vid != video_id:
                    self._telemetry.pop(oldest_vid, None)

        if file_size > 0:
            entry["total_bytes"] = int(file_size)
        if prov_id is not None and file_id is not None:
            entry["cached_bytes"] = self._cached_bytes_for_file(prov_id, file_id)
        if delta_bytes > 0 and dt > 0:
            inst_bps = delta_bytes / max(0.01, dt)
            prev_bps = float(entry.get("speed_bytes_sec") or 0)
            blended = inst_bps if prev_bps <= 0 else (prev_bps * 0.45 + inst_bps * 0.55)
            entry["speed_bytes_sec"] = int(blended)
            entry["speed_mbs"] = round(blended / (1024 * 1024), 2)
        if fetching is not None:
            entry["fetching"] = bool(fetching)
        entry["updated_at"] = now

    async def _fetch_block(
        self,
        provider: Any,
        file_id: str,
        block_idx: int,
        file_size: int,
        *,
        video_id: Optional[str] = None,
    ) -> bytes:
        prov_id = self._provider_key(provider)
        existing = self._get_block(prov_id, file_id, block_idx)
        if existing is not None:
            return existing

        b_start = block_idx * self.block_size
        b_end = min(file_size - 1, b_start + self.block_size - 1)
        expected_len = max(0, b_end - b_start + 1)
        sem = self._get_sem()

        async with sem:
            existing = self._get_block(prov_id, file_id, block_idx)
            if existing is not None:
                return existing

            if video_id:
                entry = self._telemetry.setdefault(
                    video_id,
                    {
                        "video_id": video_id,
                        "fetching": True,
                        "speed_bytes_sec": 0,
                        "speed_mbs": 0.0,
                        "cached_bytes": 0,
                        "total_bytes": int(file_size),
                        "active_workers": 0,
                        "updated_at": time.monotonic(),
                    },
                )
                entry["active_workers"] = int(entry.get("active_workers") or 0) + 1
                entry["fetching"] = True

            buf = bytearray()
            sample_t = time.monotonic()
            sample_b = 0
            try:
                async for piece in provider.read_range(file_id, b_start, b_end):
                    if not piece:
                        continue
                    buf.extend(piece)
                    now = time.monotonic()
                    if now - sample_t >= 0.15:
                        self._touch_telemetry(
                            video_id,
                            file_size=file_size,
                            delta_bytes=len(buf) - sample_b,
                            dt=now - sample_t,
                            fetching=True,
                        )
                        sample_t = now
                        sample_b = len(buf)
                now = time.monotonic()
                if len(buf) > sample_b:
                    self._touch_telemetry(
                        video_id,
                        file_size=file_size,
                        delta_bytes=len(buf) - sample_b,
                        dt=max(0.01, now - sample_t),
                        fetching=True,
                    )
            finally:
                if video_id and video_id in self._telemetry:
                    cur_w = max(0, int(self._telemetry[video_id].get("active_workers") or 0) - 1)
                    self._telemetry[video_id]["active_workers"] = cur_w

        data = bytes(buf[:expected_len]) if len(buf) > expected_len else bytes(buf)
        if len(data) == expected_len:
            self._store_block(prov_id, file_id, block_idx, data)
            self._touch_telemetry(video_id, file_size=file_size, prov_id=prov_id, file_id=file_id)
        return data

    def _schedule_block(
        self,
        provider: Any,
        file_id: str,
        block_idx: int,
        file_size: int,
        *,
        video_id: Optional[str] = None,
    ) -> Optional[asyncio.Task[bytes]]:
        if block_idx < 0 or block_idx * self.block_size >= file_size:
            return None
        prov_id = self._provider_key(provider)
        if self._get_block(prov_id, file_id, block_idx) is not None:
            return None
        loop_id = id(asyncio.get_running_loop())
        inflight_key = (loop_id, prov_id, file_id, block_idx)
        existing_task = self._inflight.get(inflight_key)
        if existing_task is not None and not existing_task.done():
            return existing_task

        task = asyncio.create_task(
            self._fetch_block(provider, file_id, block_idx, file_size, video_id=video_id)
        )
        self._inflight[inflight_key] = task

        def _cleanup(done_task: asyncio.Task[bytes]) -> None:
            if self._inflight.get(inflight_key) is done_task:
                self._inflight.pop(inflight_key, None)
            if not done_task.cancelled():
                _ = done_task.exception()

        task.add_done_callback(_cleanup)
        return task

    def _schedule_ahead(
        self,
        provider: Any,
        file_id: str,
        from_block: int,
        max_block: int,
        file_size: int,
        *,
        video_id: Optional[str] = None,
    ) -> None:
        end_prefetch = min(max_block, from_block + self.readahead_workers - 1)
        for b in range(from_block, end_prefetch + 1):
            self._schedule_block(provider, file_id, b, file_size, video_id=video_id)

    def _yield_slice_chunks(self, block_data: bytes, block_start: int, req_start: int, req_end: int):
        s0 = max(0, req_start - block_start)
        s1 = min(len(block_data), req_end - block_start + 1)
        if s1 <= s0:
            return
        for pos in range(s0, s1, self.yield_size):
            yield block_data[pos : min(s1, pos + self.yield_size)]

    async def stream_range_fast(
        self,
        provider: Any,
        file_id: str,
        start: int,
        end: int,
        file_size: int,
        *,
        video_id: Optional[str] = None,
    ) -> AsyncIterator[bytes]:
        """Yield requested byte range with instant first-byte streaming + 4x parallel read-ahead."""
        if file_size <= 0 or start < 0 or end < start or end >= file_size:
            return

        prov_id = self._provider_key(provider)
        loop_id = id(asyncio.get_running_loop())
        first_block = start // self.block_size
        last_block = end // self.block_size
        max_file_block = (file_size - 1) // self.block_size

        if video_id:
            self._active_streams[video_id] = self._active_streams.get(video_id, 0) + 1
            self._touch_telemetry(video_id, file_size=file_size, prov_id=prov_id, file_id=file_id, fetching=True)

        try:
            # Skip multi-block readahead for tiny metadata/probe requests (<256 KB like Safari bytes=0-1 or MKV EOF moov)
            req_len = max(0, end - start + 1)
            is_tiny_probe = req_len < 256 * 1024
            prefetch_ceiling = first_block if is_tiny_probe else min(max_file_block, last_block + 1)

            # Fast first-block delivery
            b0_start = first_block * self.block_size
            b0_end = min(file_size - 1, b0_start + self.block_size - 1)
            cached_b0 = self._get_block(prov_id, file_id, first_block)
            inflight_b0 = self._inflight.get((loop_id, prov_id, file_id, first_block))

            if cached_b0 is not None:
                self._schedule_ahead(
                    provider, file_id, first_block + 1, prefetch_ceiling, file_size, video_id=video_id
                )
                for chunk in self._yield_slice_chunks(cached_b0, b0_start, start, end):
                    yield chunk
            elif inflight_b0 is not None and not inflight_b0.done():
                self._schedule_ahead(
                    provider, file_id, first_block + 1, prefetch_ceiling, file_size, video_id=video_id
                )
                b0_data = await inflight_b0
                for chunk in self._yield_slice_chunks(b0_data, b0_start, start, end):
                    yield chunk
            elif is_tiny_probe and first_block == last_block:
                # Tiny probe miss (e.g. Safari Range: bytes=0-1): serve exact byte range directly without pulling 4 MB
                async for raw_piece in provider.read_range(file_id, start, end):
                    if raw_piece:
                        yield raw_piece
                return
            else:
                # Stream block 0 chunks immediately as they arrive while prefetching next blocks in parallel.
                self._schedule_ahead(
                    provider, file_id, first_block + 1, prefetch_ceiling, file_size, video_id=video_id
                )
                expected_b0 = b0_end - b0_start + 1
                b0_buf = bytearray()
                cur_offset = b0_start
                t_sample = time.monotonic()
                b_sample = 0
                if video_id and video_id in self._telemetry:
                    self._telemetry[video_id]["active_workers"] = int(
                        self._telemetry[video_id].get("active_workers") or 0
                    ) + 1
                try:
                    async for raw_piece in provider.read_range(file_id, b0_start, b0_end):
                        if not raw_piece:
                            continue
                        piece_len = len(raw_piece)
                        b0_buf.extend(raw_piece)

                        now = time.monotonic()
                        if now - t_sample >= 0.15:
                            self._touch_telemetry(
                                video_id,
                                file_size=file_size,
                                delta_bytes=len(b0_buf) - b_sample,
                                dt=now - t_sample,
                                fetching=True,
                            )
                            t_sample = now
                            b_sample = len(b0_buf)

                        piece_start = cur_offset
                        piece_end = cur_offset + piece_len - 1
                        cur_offset += piece_len

                        ov_start = max(piece_start, start)
                        ov_end = min(piece_end, end)
                        if ov_end >= ov_start:
                            slice_view = raw_piece[ov_start - piece_start : ov_end - piece_start + 1]
                            for p in range(0, len(slice_view), self.yield_size):
                                yield slice_view[p : min(len(slice_view), p + self.yield_size)]
                finally:
                    if video_id and video_id in self._telemetry:
                        self._telemetry[video_id]["active_workers"] = max(
                            0, int(self._telemetry[video_id].get("active_workers") or 0) - 1
                        )

                if len(b0_buf) >= expected_len_safe(expected_b0):
                    self._store_block(prov_id, file_id, first_block, bytes(b0_buf[:expected_b0]))
                    self._touch_telemetry(video_id, file_size=file_size, prov_id=prov_id, file_id=file_id)

            # Subsequent aligned blocks (served from parallel prefetch workers)
            for block_idx in range(first_block + 1, last_block + 1):
                self._schedule_ahead(
                    provider, file_id, block_idx + 1, prefetch_ceiling, file_size, video_id=video_id
                )
                block_start = block_idx * self.block_size
                block_data = self._get_block(prov_id, file_id, block_idx)
                if block_data is None:
                    task = self._schedule_block(
                        provider, file_id, block_idx, file_size, video_id=video_id
                    )
                    if task is not None:
                        block_data = await task
                    else:
                        block_data = await self._fetch_block(
                            provider, file_id, block_idx, file_size, video_id=video_id
                        )
                for chunk in self._yield_slice_chunks(block_data, block_start, start, end):
                    yield chunk
        finally:
            if video_id:
                rem = max(0, self._active_streams.get(video_id, 1) - 1)
                if rem == 0:
                    self._active_streams.pop(video_id, None)
                    entry = self._telemetry.get(video_id)
                    if entry is not None:
                        entry["fetching"] = int(entry.get("active_workers") or 0) > 0
                        entry["updated_at"] = time.monotonic()
                else:
                    self._active_streams[video_id] = rem

    async def prewarm_cloud_file(
        self,
        provider: Any,
        file_id: str,
        *,
        video_id: Optional[str] = None,
    ) -> int:
        """Warm block 0 (header/start) and EOF block (MP4 moov atom) into RAM in parallel."""
        meta = await self.get_metadata_cached(provider, file_id)
        file_size = max(0, int(getattr(meta, "size", 0) or 0))
        if file_size <= 0:
            return 0

        targets: Set[int] = {0}
        last_block = (file_size - 1) // self.block_size
        if last_block > 0:
            targets.add(last_block)

        tasks = []
        for idx in sorted(targets):
            t = self._schedule_block(provider, file_id, idx, file_size, video_id=video_id)
            if t is not None:
                tasks.append(t)

        if tasks:
            await asyncio.gather(*tasks)

        prov_id = self._provider_key(provider)
        warmed = 0
        for idx in targets:
            blk = self._get_block(prov_id, file_id, idx)
            if blk is not None:
                warmed += len(blk)
        self._touch_telemetry(video_id, file_size=file_size, prov_id=prov_id, file_id=file_id, fetching=False)
        return warmed

    def get_stream_status(self, video_id: str) -> Dict[str, Any]:
        """Return live Drive fetch telemetry for the mobile player HUD."""
        entry = self._telemetry.get(video_id)
        if entry is None:
            return {
                "video_id": video_id,
                "fetching": False,
                "speed_bytes_sec": 0,
                "speed_mbs": 0.0,
                "cached_bytes": 0,
                "total_bytes": 0,
                "active_workers": 0,
            }
        now = time.monotonic()
        active_streams = self._active_streams.get(video_id, 0)
        active_workers = int(entry.get("active_workers") or 0)
        stale = active_streams == 0 and active_workers == 0 and (now - float(entry.get("updated_at") or 0)) > 15.0
        return {
            "video_id": video_id,
            "fetching": False if stale else bool(entry.get("fetching") or active_streams > 0 or active_workers > 0),
            "speed_bytes_sec": 0 if stale else int(entry.get("speed_bytes_sec") or 0),
            "speed_mbs": 0.0 if stale else float(entry.get("speed_mbs") or 0.0),
            "cached_bytes": int(entry.get("cached_bytes") or 0),
            "total_bytes": int(entry.get("total_bytes") or 0),
            "active_workers": 0 if stale else active_workers,
        }


def expected_len_safe(expected_len: int) -> int:
    return max(0, int(expected_len))


drive_stream_accelerator = DriveStreamAccelerator()
