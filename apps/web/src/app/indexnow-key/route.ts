export function GET() {
  const key = process.env.INDEXNOW_KEY?.trim();
  if (!key || !/^[a-z0-9-]{8,128}$/i.test(key)) return new Response(null, { status: 404 });

  return new Response(key, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
