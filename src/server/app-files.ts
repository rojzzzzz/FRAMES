import { createHash } from 'node:crypto';
import { Body } from './send-body.ts';

/** The name Vite gives a file of the build: it changes with the content. */
const HASHED = /^\/assets\/.+-[\w-]{8}\.\w+$/;

/** The app's own files as a browser may keep them, each compressed once until a new build changes it. */
export class AppFiles {
  private readonly files = new Map<string, { etag: string; body: Body }>();
  of(pathname: string, file: string, bytes: Buffer) {
    // Weak, because one tag stands for every encoding of the file.
    const etag = `W/"${createHash('sha256').update(bytes).digest('base64url')}"`;
    let known = this.files.get(file);
    if (known?.etag !== etag) this.files.set(file, known = { etag, body: new Body(bytes, { lasting: true }) });
    // The page names the files of its build, so a browser asks about it every time. It can come with a cookie, so only the browser itself may keep it.
    const caching = HASHED.test(pathname) ? 'public, max-age=31536000, immutable' : 'private, no-cache';
    return { body: known.body, headers: { 'Cache-Control': caching, ETag: etag, Vary: 'Accept-Encoding' }, isCurrent: (ifNoneMatch = '') => ifNoneMatch.split(',').some(tag => tag.trim() === etag) };
  }
}
