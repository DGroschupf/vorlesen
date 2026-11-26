"""Change the speaking speed of streamed audio without changing the pitch (WSOLA)."""

import numpy as np
from audiotsm import wsola
from audiotsm.io.array import ArrayReader, ArrayWriter


PADDING = 4096  # samples, longer than what WSOLA keeps buffered


class Tempo:
    def __init__(self, speed: float = 1.0):
        self._tsm = None if speed == 1.0 else wsola(channels=1, speed=speed)

    def feed(self, audio: np.ndarray) -> np.ndarray:
        if self._tsm is None:
            return audio
        reader = ArrayReader(audio.reshape(1, -1))
        writer = ArrayWriter(channels=1)
        while not reader.empty:
            self._tsm.run(reader, writer, flush=False)
        return writer.data[0].astype(np.float32)

    def flush(self) -> np.ndarray:
        """Return what is still buffered. Call once, after the last feed()."""
        if self._tsm is None:
            return np.zeros(0, dtype=np.float32)
        # WSOLA drops its last partial frames, so push the end of the speech through with silence.
        tail = self.feed(np.zeros(PADDING, dtype=np.float32))
        writer = ArrayWriter(channels=1)
        while not self._tsm.flush_to(writer)[1]:
            pass
        return np.concatenate([tail, writer.data[0].astype(np.float32)])
