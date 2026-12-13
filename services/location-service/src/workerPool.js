import { Worker } from 'worker_threads';
import path from 'path';
import { fileURLToPath } from 'url';
import os from 'os';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export class GeoWorkerPool {
  constructor(size = Math.max(2, Math.min(4, os.cpus().length))) {
    this.size = size;
    this.workers = [];
    this.nextWorkerIdx = 0;
    this.taskSeq = 1;
    this.pending = new Map();

    const workerScript = path.resolve(__dirname, 'workers/geoWorker.js');
    for (let i = 0; i < this.size; i += 1) {
      const worker = new Worker(workerScript);
      worker.on('message', ({ taskId, ok, result, error }) => {
        const entry = this.pending.get(taskId);
        if (!entry) return;
        this.pending.delete(taskId);
        if (ok) entry.resolve(result);
        else entry.reject(new Error(error));
      });
      worker.on('error', (err) => {
        for (const [id, entry] of this.pending.entries()) {
          if (entry.worker === worker) {
            this.pending.delete(id);
            entry.reject(err);
          }
        }
      });
      this.workers.push(worker);
    }
  }

  run(type, payload) {
    return new Promise((resolve, reject) => {
      const worker = this.workers[this.nextWorkerIdx % this.size];
      this.nextWorkerIdx += 1;
      const taskId = this.taskSeq++;
      this.pending.set(taskId, { resolve, reject, worker });
      worker.postMessage({ taskId, type, payload });
    });
  }

  async destroy() {
    await Promise.all(this.workers.map((w) => w.terminate()));
  }
}
