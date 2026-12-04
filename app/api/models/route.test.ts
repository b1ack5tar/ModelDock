import { describe, expect, it } from 'vitest';
import { POST } from './route';

describe('POST /api/models', () => {
  it('rejects cross-site requests with 403', async () => {
    const req = new Request('https://chat.example.com/api/models', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example.com',
        'sec-fetch-site': 'cross-site',
      },
      body: JSON.stringify({
        id: 'deepseek',
        apiKey: 'k',
        baseURL: 'https://api.deepseek.com',
      }),
    });

    const response = await POST(req);
    expect(response.status).toBe(403);
  });

  it('rejects cloud metadata URLs with 400', async () => {
    const req = new Request('http://localhost:3000/api/models', {
      method: 'POST',
      body: JSON.stringify({
        id: 'custom',
        apiKey: 'k',
        baseURL: 'http://169.254.169.254/latest',
      }),
    });

    const response = await POST(req);
    expect(response.status).toBe(400);
  });
});
