/** The file Google offers for download after an OAuth client was created. */
export function readGoogleClient(text: string): { id: string; secret: string } {
  let data: { installed?: { client_id?: unknown; client_secret?: unknown }; web?: unknown } | null = null;
  try { data = JSON.parse(text); } catch { /* handled below */ }
  if (data?.web) throw new Error('This client is a web application. Create one of the type Desktop app.');
  const { client_id: id, client_secret: secret } = data?.installed ?? {};
  if (typeof id !== 'string' || typeof secret !== 'string') throw new Error('This is not the client file from Google. Its name starts with client_secret.');
  return { id, secret };
}
