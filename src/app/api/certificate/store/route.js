import { NextResponse } from "next/server"
import PocketBase from "pocketbase"
import { clientIp, createRateLimiter, verifyZepUser } from "@/lib/submission-guard"

// Stores the PDF a user generated on the dashboard in conf_certificates.pdf (Zep Research PocketBase).
// The collection lets a user create their own certificate request, but only Zep Research admins may update a record,
// so the browser cannot attach the file itself. This route checks the user's session and that the certificate is
// theirs, then writes the file as a PocketBase superuser (ZEP_PB_ADMIN_EMAIL / ZEP_PB_ADMIN_PASSWORD).
// The first stored PDF is kept: a later call for the same certificate does nothing.

const MAX_BYTES = 8 * 1024 * 1024
const rateLimited = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 })
const fail = (status, error) => NextResponse.json({ error }, { status })

const admin = new PocketBase(process.env.NEXT_PUBLIC_PB_URL_ZEP || "https://admin.zepresearch.com")
admin.autoCancellation(false)

async function signInAsAdmin() {
  const email = process.env.ZEP_PB_ADMIN_EMAIL
  const password = process.env.ZEP_PB_ADMIN_PASSWORD
  if (!email || !password) throw new Error("ZEP_PB_ADMIN_EMAIL / ZEP_PB_ADMIN_PASSWORD are not set on this server")
  if (admin.authStore.isValid && admin.authStore.isSuperuser) return
  await admin.collection("_superusers").authWithPassword(email, password)
}

export async function POST(request) {
  if (rateLimited(clientIp(request))) return fail(429, "Too many requests. Please wait a few minutes.")

  let form
  try {
    form = await request.formData()
  } catch {
    return fail(400, "The certificate could not be read.")
  }

  const { user } = await verifyZepUser(String(request.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""))
  if (!user) return fail(401, "Your session has expired. Sign in again.")

  const id = String(form.get("certificate") || "")
  const file = form.get("pdf")
  if (!/^[a-z0-9]{15}$/.test(id)) return fail(400, "Unknown certificate.")
  if (!file || typeof file === "string" || !file.size) return fail(400, "No PDF was sent.")
  if (file.size > MAX_BYTES) return fail(413, "The PDF is too large.")
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  if (String.fromCharCode(...head) !== "%PDF") return fail(400, "That file is not a PDF.")

  try {
    await signInAsAdmin()
    const record = await admin.collection("conf_certificates").getOne(id)
    if (record.user !== user.id) return fail(403, "This certificate belongs to another account.")
    if (record.status === "rejected") return fail(409, "This certificate was declined.")
    if (record.pdf) return NextResponse.json({ ok: true, stored: false, record })

    const body = new FormData()
    body.append("pdf", new File([await file.arrayBuffer()], `${record.certificate_no || "certificate"}.pdf`, { type: "application/pdf" }))
    body.append("status", "generated")
    const saved = await admin.collection("conf_certificates").update(id, body)
    return NextResponse.json({ ok: true, stored: true, record: saved })
  } catch (error) {
    console.error("[certificate/store] Failed:", id, error?.status, JSON.stringify(error?.response || error?.message))
    return fail(500, "The certificate PDF could not be saved just now.")
  }
}
