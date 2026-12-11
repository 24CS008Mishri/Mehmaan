import { createHash } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const artifactTasks = ['intent', 'recommendation', 'demand', 'robot_eta', 'anomaly', 'dispatch'] as const;
type ArtifactTask = (typeof artifactTasks)[number];
type ArtifactVersion = { task: ArtifactTask; modelId: string; version: number };
export type ArtifactMetadata = { uri: string; checksum: string };
export interface ArtifactStore {
  put(version: ArtifactVersion, bytes: Uint8Array): Promise<ArtifactMetadata>;
  read(version: ArtifactVersion, expectedChecksum: string): Promise<Uint8Array>;
}

function artifactKey({ task, modelId, version }: ArtifactVersion) {
  if (!artifactTasks.includes(task) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(modelId) ||
      !Number.isSafeInteger(version) || version < 1) {
    throw new Error('Invalid artifact task, model ID, or version.');
  }
  return `${task}/${modelId}/v${version}/artifact.bin`;
}

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function assertWithin(root: string, path: string) {
  const child = relative(root, path);
  if (child === '..' || child.startsWith('..' + sep) || isAbsolute(child)) {
    throw new Error('Artifact path leaves the configured root.');
  }
}

export async function initializeArtifactRoot(root: string) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const directory = await realpath(root);
  for (const task of artifactTasks) {
    const folder = join(directory, task);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    assertWithin(directory, await realpath(folder));
  }
}

export function localArtifactStore(root: string): ArtifactStore {
  const configuredRoot = resolve(root);
  return {
    async put(version, bytes) {
      const key = artifactKey(version);
      const content = Buffer.from(bytes);
      const checksum = digest(content);
      await initializeArtifactRoot(configuredRoot);
      const directory = await realpath(configuredRoot);
      const destination = join(directory, key);
      // Check each existing prefix before creating the next directory.
      let parent = directory;
      for (const segment of dirname(key).split(/[\\/]/)) {
        const child = join(parent, segment);
        await mkdir(child, { recursive: true, mode: 0o700 });
        parent = await realpath(child);
        assertWithin(directory, parent);
      }
      const staging = await mkdtemp(join(parent, '.staged-'));
      const file = join(staging, 'artifact.bin');
      try {
        await writeFile(file, content, { flag: 'wx', mode: 0o600, flush: true });
        try {
          await link(file, destination);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          const existing = await realpath(destination);
          assertWithin(directory, existing);
          if (digest(await readFile(existing)) !== checksum) throw new Error('Artifact version already has different bytes.');
        }
      } finally {
        await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
        await rmdir(staging);
      }
      return { uri: `local:///${key}`, checksum };
    },
    async read(version, expectedChecksum) {
      const directory = await realpath(configuredRoot);
      const file = await realpath(join(directory, artifactKey(version)));
      assertWithin(directory, file);
      const bytes = await readFile(file);
      if (digest(bytes) !== expectedChecksum) throw new Error('Model artifact checksum mismatch.');
      return bytes;
    },
  };
}
