import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { sshPool, type SshTarget } from '@/lib/ssh';
import { s3ClientForSafe } from './client';
import type { S3Storage } from '@/lib/prisma';

/**
 * Stream a file that lives on a remote server up to S3 via SFTP → local temp →
 * PutObject. Avoids shelling out to `base64` over SSH, which fails for large
 * dumps (node-ssh ERR_OUTPUT_TOO_LARGE).
 */
export async function uploadFileFromServer(
  target: SshTarget,
  remotePath: string,
  key: string,
  storage: S3Storage,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'peon-s3-upload-'));
  const localPath = join(dir, 'payload');
  try {
    await sshPool.getFile(target, remotePath, localPath);
    const client = await s3ClientForSafe(storage);
    await client.send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: key,
        Body: createReadStream(localPath),
      }),
    );
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
