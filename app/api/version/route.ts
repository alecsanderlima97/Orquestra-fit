// Versão publicada. O app aberto compara com a versão que ele carregou para avisar que há atualização.
export const dynamic = "force-static";

export function GET() {
  return Response.json({ version: process.env.NEXT_PUBLIC_APP_VERSION ?? null });
}
