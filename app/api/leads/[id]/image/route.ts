import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** A lead's saved profile image. Protected by proxy.ts like every other route. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) return new Response("Not found", { status: 404 });
  const [image] = await db()<{ image_data: Buffer }[]>`SELECT image_data FROM lead_images WHERE lead_id = ${Number(id)}`;
  if (!image) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(image.image_data), {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "private, max-age=604800, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
