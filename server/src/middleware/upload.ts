import multer from 'multer';
import { AVATAR_MAX_BYTES, MAX_FILES, MAX_UPLOAD_BYTES } from '../domain/uploads.js';

/**
 * Files are buffered in memory so the content can be sniffed before anything is
 * written to disk (GAP-10). The real per-type limits are enforced in
 * `validateUpload`; this ceiling just stops an oversized body early.
 */
export const uploadFiles = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: MAX_FILES },
}).array('attachments', MAX_FILES);

/**
 * FR-10.1 / GAP-13 - a single profile photo. Buffered in memory like any other
 * upload so the content can be sniffed before it reaches disk; the real limit
 * is enforced by `validateAvatar`.
 */
export const uploadAvatar = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: AVATAR_MAX_BYTES, files: 1 },
}).single('photo');
