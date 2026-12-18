/* Builds a records-request letter in the browser. Nothing is stored or sent. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const f = {
    where: $("where"), agency: $("agency"), records: $("records"), from: $("from"), to: $("to"),
    name: $("name"), outlet: $("outlet"), media: $("media"),
  };
  const letter = $("letter");
  const portal = $("open-portal");

  const PORTALS = {
    ph: { href: "https://www.foi.gov.ph/", label: "Open eFOI portal (new tab)" },
    us: { href: "https://www.foia.gov/request", label: "Open FOIA.gov request (new tab)" },
    pr: { href: "https://bvirtualogp.pr.gov/ogp/Bvirtual/leyesreferencia/PDF/2-ingles/141-2019.pdf", label: "Read Ley 141-2019 (new tab)" },
  };

  const v = (el, fallback) => el.value.trim() || fallback;
  const fmt = (d, locale) => d ? new Date(d + "T00:00:00").toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric" }) : "";

  function range(locale, words) {
    const a = fmt(f.from.value, locale), b = fmt(f.to.value, locale);
    if (a && b) return ` ${words.between} ${a} ${words.and} ${b}`;
    if (a) return ` ${words.since} ${a}`;
    if (b) return ` ${words.until} ${b}`;
    return "";
  }

  function build() {
    const where = f.where.value;
    const media = f.media.checked;
    const today = fmt(new Date().toISOString().slice(0, 10), where === "pr" ? "es-PR" : "en-US");

    if (where === "pr") {
      const agency = v(f.agency, "[Nombre de la agencia]");
      const records = v(f.records, "[Describa los documentos]");
      const name = v(f.name, "[Su nombre]");
      const outlet = f.outlet.value.trim();
      return [
        today, "",
        `Oficial de Información`, agency, "",
        "Asunto: Solicitud de información pública al amparo de la Ley Núm. 141-2019", "",
        "Saludos:", "",
        `Conforme a la Ley Núm. 141-2019, Ley de Transparencia y Procedimiento Expedito para el Acceso a la Información Pública, solicito copia de los siguientes documentos${range("es-PR", { between: "entre el", and: "y el", since: "desde el", until: "hasta el" })}:`, "",
        records, "",
        media ? "Solicito los documentos en formato electrónico, enviados por correo electrónico. Esta solicitud se hace con fines periodísticos y de interés público, por lo que solicito que no se impongan cargos." : "Solicito los documentos en formato electrónico si están disponibles.", "",
        "Si alguna parte de la información se deniega, solicito que se me indique por escrito el fundamento legal de la denegación y que se me entregue el resto de la información.", "",
        "Gracias por su atención.", "",
        "Atentamente,", name + (outlet ? `\n${outlet}` : ""),
      ].join("\n");
    }

    const agency = v(f.agency, "[Agency name]");
    const records = v(f.records, "[Describe the records]");
    const name = v(f.name, "[Your name]");
    const outlet = f.outlet.value.trim();
    const r = range("en-US", { between: "dated between", and: "and", since: "dated on or after", until: "dated on or before" });

    if (where === "us") {
      return [
        today, "",
        "FOIA Officer", agency, "",
        "Re: Freedom of Information Act request", "",
        "Dear FOIA Officer:", "",
        `Under the Freedom of Information Act, 5 U.S.C. § 552, I request copies of the following records${r}:`, "",
        records, "",
        media
          ? `I am a member of the news media${outlet ? ` working for ${outlet}` : ""} and request classification as a representative of the news media for fee purposes. I also request a waiver of all fees, because disclosure is in the public interest and will contribute significantly to public understanding of government operations. This request is not for commercial use. Please provide records in electronic format.`
          : "Please provide records in electronic format. Please tell me before incurring fees above $25.", "",
        "If any part of this request is denied, please cite the specific exemption for each withholding and release all reasonably segregable portions.", "",
        "Thank you for your help.", "",
        "Sincerely,", name + (outlet ? `\n${outlet}` : ""),
      ].join("\n");
    }

    return [
      today, "",
      "FOI Receiving Officer", agency, "",
      "Re: Request for information under Executive Order No. 2, s. 2016", "",
      "Dear FOI Receiving Officer:", "",
      `Under Executive Order No. 2, s. 2016 on Freedom of Information, I request copies of the following records${r}:`, "",
      records, "",
      `Purpose: ${media ? `news reporting in the public interest${outlet ? ` for ${outlet}` : ""}` : "[State your purpose]"}.`, "",
      media ? "Please send the records in electronic format by email or through the eFOI portal. As this request is for journalism in the public interest, I ask that any fees be waived." : "Please send the records in electronic format if available.", "",
      "If any part of this request is denied, please state the exception that applies in writing and release the remaining information.", "",
      "Thank you.", "",
      "Sincerely,", name + (outlet ? `\n${outlet}` : ""),
    ].join("\n");
  }

  function update() {
    letter.value = build();
    const p = PORTALS[f.where.value];
    portal.href = p.href;
    portal.textContent = p.label;
  }

  Object.values(f).forEach((el) => { el.addEventListener("input", update); el.addEventListener("change", update); });

  $("copy-letter").addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    let ok = false;
    try { await navigator.clipboard.writeText(letter.value); ok = true; } catch {
      letter.focus(); letter.select();
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      btn.focus();
    }
    $("copy-status").textContent = ok ? "Letter copied." : "Could not copy. Select the letter text and copy it.";
    $("copy-note").textContent = ok ? "Copied" : "Copy failed: select the letter text";
  });

  update();
})();
