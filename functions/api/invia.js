// Cloudflare Pages Function: risponde su https://www.simonafontana.com/api/invia
// Riceve i dati del check e delle richieste di quick scan, li salva in archivio (KV "INVII")
// e li manda a Simona via Brevo. Gira sul sito stesso: se il sito è online, è online anche questa.
//
// Da impostare in Cloudflare > Workers e Pages > il progetto del sito > Impostazioni:
//   - Variabile segreta  BREVO_API_KEY = la chiave API di Brevo
//   - Associazione KV    INVII         = un namespace KV (per esempio "check-invii")
// Facoltative: DESTINATARIO (predefinito simona@simonafontana.com), MITTENTE (deve essere un mittente verificato in Brevo).

const ORIGINI = /^https:\/\/(www\.)?simonafontana\.com$/i;
const EMAIL_OK = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function htmlTable(subject, fields) {
  const rows = fields
    .map(([k, v]) => `<tr><td style="padding:8px 12px;border:1px solid #E3D6C6;background:#FAF6F0;font-weight:600;vertical-align:top">${esc(k)}</td><td style="padding:8px 12px;border:1px solid #E3D6C6;vertical-align:top">${esc(v).replace(/\n/g, "<br>")}</td></tr>`)
    .join("");
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1C2B4A"><h2 style="font-size:18px">${esc(subject)}</h2><table style="border-collapse:collapse;max-width:760px">${rows}</table></div>`;
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin") || "";
  if (origin && !ORIGINI.test(origin)) return json({ ok: false, error: "origine" }, 403);

  const raw = await request.text();
  if (raw.length > 60000) return json({ ok: false, error: "troppo lungo" }, 413);
  let data;
  try { data = JSON.parse(raw); } catch { return json({ ok: false, error: "formato" }, 400); }
  if (!data || typeof data !== "object" || Array.isArray(data)) return json({ ok: false, error: "formato" }, 400);

  const fields = Object.entries(data)
    .filter(([k]) => !k.startsWith("_"))
    .slice(0, 80)
    .map(([k, v]) => [String(k).slice(0, 300), String(v ?? "").slice(0, 3000)]);
  if (!fields.length) return json({ ok: false, error: "vuoto" }, 400);

  const subject = String(data._subject || "Nuovo messaggio dal sito").slice(0, 200);
  const replyEmail = String(data.Email || "").trim();
  const replyName = String(data.Nome || "").slice(0, 120);

  let saved = false;
  if (env.INVII) {
    const id = `${new Date().toISOString()}_${crypto.randomUUID().slice(0, 8)}`;
    try {
      await env.INVII.put(id, JSON.stringify({ subject, fields, ricevuto: new Date().toISOString() }), { metadata: { subject } });
      saved = true;
    } catch (e) { /* l'invio via mail prova comunque */ }
  }

  let sent = false;
  if (env.BREVO_API_KEY) {
    const mail = {
      sender: { name: "Sito simonafontana.com", email: env.MITTENTE || "simona@simonafontana.com" },
      to: [{ email: env.DESTINATARIO || "simona@simonafontana.com", name: "Simona Fontana" }],
      subject,
      htmlContent: htmlTable(subject, fields),
    };
    if (EMAIL_OK.test(replyEmail)) mail.replyTo = { email: replyEmail, name: replyName || replyEmail };
    try {
      const r = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(mail),
      });
      sent = r.ok;
    } catch (e) { sent = false; }
  }

  // sent: la mail è partita. saved: i dati sono comunque in archivio.
  // Se la mail non parte, la pagina prova anche FormSubmit come riserva.
  return json({ ok: sent || saved, sent, saved }, sent || saved ? 200 : 502);
}
