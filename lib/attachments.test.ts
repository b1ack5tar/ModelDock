import { describe, expect, it } from 'vitest';
import { normalizeAttachmentMediaType } from './attachments';

describe('normalizeAttachmentMediaType', () => {
  it('does not misclassify extensionless filenames as supported extensions', () => {
    expect(normalizeAttachmentMediaType('pdf', '')).toBeNull();
    expect(normalizeAttachmentMediaType('json', '')).toBeNull();
    expect(normalizeAttachmentMediaType('py', 'application/octet-stream')).toBeNull();
    expect(normalizeAttachmentMediaType('.env', '')).toBeNull();
  });

  it('recognizes valid file extensions when browser MIME type is empty', () => {
    expect(normalizeAttachmentMediaType('report.pdf', '')).toBe('application/pdf');
    expect(normalizeAttachmentMediaType('script.py', '')).toBe('text/plain');
    expect(normalizeAttachmentMediaType('photo.JPG', '')).toBe('image/jpeg');
  });
});
