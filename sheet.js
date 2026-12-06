// Spreadsheet reading and writing without external libraries.
// Reads .xlsx/.xlsm (Office Open XML) and CSV/TSV/TXT; writes simple .xlsx templates.
// Old binary .xls is not supported: the user is asked to save it as .xlsx or CSV.
(function () {
  "use strict";
  const utf8 = new TextDecoder("utf-8");

  /* ---------------- ZIP ---------------- */
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot open .xlsx files. Update the browser or save the list as CSV.");
    const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  function unzip(buf) {
    const b = new Uint8Array(buf), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let e = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error("The file is not a valid Excel (.xlsx) file.");
    const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true);
    const files = {};
    for (let k = 0; k < n; k++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error("The Excel file looks damaged.");
      const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
      const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
      const name = utf8.decode(b.subarray(p + 46, p + 46 + nl));
      const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
      files[name.replace(/^\//, "").toLowerCase()] = { method, data: b.subarray(start, start + csize) };
      p += 46 + nl + xl + cl;
    }
    return {
      has: (name) => !!files[name.toLowerCase()],
      async text(name) {
        const f = files[name.replace(/^\//, "").toLowerCase()];
        if (!f) return null;
        if (f.method === 0) return utf8.decode(f.data);
        if (f.method === 8) return utf8.decode(await inflateRaw(f.data));
        throw new Error("Unsupported compression in the Excel file.");
      },
    };
  }

  /* ---------------- XLSX reading ---------------- */
  const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
  const tags = (el, name) => Array.from(el.getElementsByTagNameNS("*", name));
  const attrLocal = (el, local) => { for (const a of el.attributes) if (a.localName === local) return a.value; return null; };
  function siText(si) { // rich text runs joined, phonetic hints skipped
    return tags(si, "t").filter((t) => !t.closest || !t.closest("rPh")).map((t) => t.textContent).join("");
  }
  function colIndex(ref) { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + c - 64; } return n - 1; }
  const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
  function isDateFormat(code) {
    const c = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    return /[dmyhs]/i.test(c) && !/[#0?]/.test(c.replace(/\.0+|,0+/g, ""));
  }
  function serialToISO(n, d1904) {
    if (!isFinite(n)) return "";
    const ms = Math.round((n + (d1904 ? 1462 : 0) - 25569) * 86400000);
    const d = new Date(ms);
    if (isNaN(d)) return "";
    return d.toISOString().slice(0, 10);
  }

  async function readXlsx(buf) {
    const z = unzip(buf);
    const wbT = await z.text("xl/workbook.xml");
    if (!wbT) throw new Error("No worksheet found in the Excel file.");
    const wb = xml(wbT);
    const d1904 = tags(wb, "workbookPr").some((p) => /^(1|true)$/.test(p.getAttribute("date1904") || ""));
    const rels = {};
    const relT = await z.text("xl/_rels/workbook.xml.rels");
    if (relT) tags(xml(relT), "Relationship").forEach((r) => {
      let t = r.getAttribute("Target") || "";
      t = t.startsWith("/") ? t.slice(1) : "xl/" + t;
      rels[r.getAttribute("Id")] = t.replace(/\/\.\//g, "/");
    });
    const shared = [];
    const ssT = await z.text("xl/sharedStrings.xml");
    if (ssT) tags(xml(ssT), "si").forEach((si) => shared.push(siText(si)));
    const dateStyles = new Set();
    const stT = await z.text("xl/styles.xml");
    if (stT) {
      const st = xml(stT), custom = {};
      tags(st, "numFmt").forEach((f) => { custom[f.getAttribute("numFmtId")] = f.getAttribute("formatCode") || ""; });
      const xfs = tags(st, "cellXfs")[0];
      if (xfs) Array.from(xfs.children).forEach((xf, i) => {
        const id = +xf.getAttribute("numFmtId") || 0;
        if (DATE_IDS.has(id) || (custom[id] && isDateFormat(custom[id]))) dateStyles.add(i);
      });
    }
    const sheets = [];
    let i = 0;
    for (const s of tags(wb, "sheet")) {
      i++;
      const state = s.getAttribute("state");
      const rid = attrLocal(s, "id");
      const path = rels[rid] || "xl/worksheets/sheet" + i + ".xml";
      const t = await z.text(path);
      if (!t) continue;
      const doc = xml(t), rows = [];
      let rIdx = -1;
      for (const r of tags(doc, "row")) {
        rIdx = r.getAttribute("r") ? +r.getAttribute("r") - 1 : rIdx + 1;
        if (rIdx > 50000) break;
        const row = [];
        let cIdx = -1;
        for (const c of Array.from(r.children).filter((x) => x.localName === "c")) {
          const ref = c.getAttribute("r");
          cIdx = ref ? colIndex(ref) : cIdx + 1;
          if (cIdx > 500) continue;
          const type = c.getAttribute("t") || "n";
          const vEl = tags(c, "v")[0], raw = vEl ? vEl.textContent : "";
          let val = "";
          if (type === "s") val = shared[+raw] ?? "";
          else if (type === "inlineStr") val = tags(c, "is").map(siText).join("");
          else if (type === "b") val = raw === "1" ? "TRUE" : raw === "0" ? "FALSE" : "";
          else if (type === "e") val = "";
          else if (type === "str" || type === "d") val = raw;
          else if (raw !== "") {
            const n = Number(raw);
            val = dateStyles.has(+(c.getAttribute("s") || 0)) ? serialToISO(n, d1904) : fmtNum(n, raw);
          }
          row[cIdx] = val;
        }
        rows[rIdx] = row;
      }
      sheets.push({ name: s.getAttribute("name") || "Sheet " + i, hidden: !!state && state !== "visible", rows: tidy(rows) });
    }
    if (!sheets.length) throw new Error("No worksheet found in the Excel file.");
    return sheets;
  }
  function fmtNum(n, raw) {
    if (!isFinite(n)) return raw;
    if (Number.isInteger(n)) return Math.abs(n) < 1e21 ? BigInt(n).toString() : raw;
    return String(+n.toPrecision(12));
  }
  function tidy(rows) {
    const out = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || [];
      const a = [];
      for (let j = 0; j < r.length; j++) a[j] = r[j] == null ? "" : String(r[j]).replace(/ /g, " ").trim();
      out.push(a);
    }
    while (out.length && !out[out.length - 1].some(Boolean)) out.pop();
    return out;
  }

  /* ---------------- CSV reading ---------------- */
  function decodeText(buf) {
    const b = new Uint8Array(buf);
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(b); }
    catch (e) { return new TextDecoder("windows-1254").decode(b); } // Excel CSV on Turkish/German Windows; covers ä ö ü ß ç ğ ı ş
  }
  function parseCsv(text) {
    text = text.replace(/^﻿/, "");
    let delim = null;
    const m = text.match(/^"?sep=(.)"?\r?\n/i);
    if (m) { delim = m[1]; text = text.slice(m[0].length); }
    if (!delim) {
      const head = text.split(/\r?\n/).slice(0, 5).join("\n").replace(/"[^"]*"/g, "");
      let best = ",", bc = 0;
      for (const d of [";", ",", "\t", "|"]) { const c = head.split(d).length - 1; if (c > bc) { bc = c; best = d; } }
      delim = best;
    }
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"' && cell === "") q = true;
      else if (ch === delim) { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += ch;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return tidy(rows);
  }

  async function read(file) {
    const buf = await file.arrayBuffer();
    const b = new Uint8Array(buf.slice(0, 8));
    if (b[0] === 0x50 && b[1] === 0x4b) {
      return readXlsx(buf);
    }
    if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0)
      throw new Error("This is an old Excel file (.xls). Open it in Excel and use “Save as” → Excel workbook (.xlsx) or CSV, then upload that.");
    if (/\.(ods|numbers)$/i.test(file.name)) throw new Error("Please save the list as Excel (.xlsx) or CSV first.");
    return [{ name: file.name.replace(/\.[^.]+$/, ""), rows: parseCsv(decodeText(buf)) }];
  }

  /* ---------------- XLSX writing (templates) ---------------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(d) { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let off = 0;
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.data === "string" ? enc.encode(f.data) : f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true);
      h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint16(10, 0, true); c.setUint16(12, 0, true); c.setUint16(14, 0x21, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
      c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    }
    const csize = central.reduce((s, a) => s + a.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, csize, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }
  const x = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  function colName(i) { let s = ""; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function sheetXml(rows, widths) {
    const cols = widths ? "<cols>" + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("") + "</cols>" : "";
    const body = rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => {
      const ref = colName(ci) + (ri + 1), st = ri === 0 ? ' s="1"' : "";
      if (typeof v === "number") return `<c r="${ref}"${st}><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${x(v)}</t></is></c>`;
    }).join("") + "</row>").join("");
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      + cols + "<sheetData>" + body + "</sheetData></worksheet>";
  }
  // sheets: [{name, rows: [[...]], widths?: [..]}]; first row of each sheet is bold
  function writeXlsx(sheets) {
    const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const files = [
      { name: "[Content_Types].xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        + sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") + "</Types>" },
      { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook ${ns}><sheets>` + sheets.map((s, i) => `<sheet name="${x(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + "</sheets></workbook>" },
      { name: "xl/_rels/workbook.xml.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: "xl/styles.xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
      ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s.rows, s.widths) })),
    ];
    return zip(files);
  }

  window.Sheet = { read, parseCsv, readXlsx, writeXlsx };
})();
