import { Readable } from 'stream';

export interface StorageObjectHead {
  contentLength?: number;
  contentType?: string;
}

export interface StorageHealthStatus {
  ok: boolean;
  mode: 's3' | 'memory';
  error?: string;
}

export abstract class StorageService {
  abstract createPresignedPutUrl(
    key: string,
    contentType: string,
    expiresInSeconds: number,
  ): Promise<string>;

  abstract createPresignedGetUrl(key: string, expiresInSeconds: number): Promise<string>;

  abstract putObject(key: string, body: Buffer | Readable, contentType: string): Promise<void>;

  abstract getObjectStream(key: string): Promise<Readable>;

  abstract getObjectBuffer(key: string): Promise<Buffer>;

  abstract headObject(key: string): Promise<StorageObjectHead | null>;

  abstract deleteObject(key: string): Promise<void>;

  abstract checkHealth(): Promise<StorageHealthStatus>;
}
