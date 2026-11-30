import { Injectable } from '@nestjs/common';
import { Readable } from 'stream';
import { StorageHealthStatus, StorageObjectHead, StorageService } from './storage.service';

interface StoredEntry {
  body: Buffer;
  contentType: string;
}

@Injectable()
export class InMemoryStorageService extends StorageService {
  private readonly objects = new Map<string, StoredEntry>();

  createPresignedPutUrl(
    key: string,
    _contentType: string,
    expiresInSeconds: number,
  ): Promise<string> {
    return Promise.resolve(`memory://put/${encodeURIComponent(key)}?expiresIn=${expiresInSeconds}`);
  }

  createPresignedGetUrl(key: string, expiresInSeconds: number): Promise<string> {
    return Promise.resolve(`memory://get/${encodeURIComponent(key)}?expiresIn=${expiresInSeconds}`);
  }

  async putObject(key: string, body: Buffer | Readable, contentType: string): Promise<void> {
    const buffer = Buffer.isBuffer(body) ? body : await streamToBuffer(body);
    this.objects.set(key, { body: buffer, contentType });
  }

  getObjectStream(key: string): Promise<Readable> {
    const entry = this.objects.get(key);
    if (!entry) {
      return Promise.reject(new Error(`Object not found: ${key}`));
    }
    return Promise.resolve(Readable.from(entry.body));
  }

  getObjectBuffer(key: string): Promise<Buffer> {
    const entry = this.objects.get(key);
    if (!entry) {
      return Promise.reject(new Error(`Object not found: ${key}`));
    }
    return Promise.resolve(Buffer.from(entry.body));
  }

  headObject(key: string): Promise<StorageObjectHead | null> {
    const entry = this.objects.get(key);
    if (!entry) {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      contentLength: entry.body.length,
      contentType: entry.contentType,
    });
  }

  deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  checkHealth(): Promise<StorageHealthStatus> {
    return Promise.resolve({ ok: true, mode: 'memory' });
  }

  clear(): void {
    this.objects.clear();
  }
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}
