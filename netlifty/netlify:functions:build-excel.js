import fs from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";

const SLOTS_META = [
  { colStart: 2, headerRow: 6, colHeadRow: 7 },    // ① 10:00～11:00 (B)
  { colStart: 8, headerRow: 6, colHeadRow: 7 },    // ② 11:00～12:00 (H)
  { colStart: 14, headerRow: 6, colHeadRow: 7 },   // ③ 12:00～13:00 (N)
  { colStart: 20, headerRow: 6, colHeadRow: 7 },   // ④ 13:00～14:00 (T)
  { colStart: 26, headerRow: 6, colHeadRow: 7 },   // ⑤ 14:00～15:00 (Z)
  { colStart: 2, headerRow: 41, colHeadRow: 42 },  // ⑥ 15:00～16:00 (B)
  { colStart: 8, headerRow: 41, colHeadRow: 42 },  // ⑦ 16:00～17:00 (H)
  { colStart: 14, headerRow: 41, colHeadRow: 42 }, // ⑧ 17:00～18:00 (N)
  { colStart: 20, headerRow: 41, colHeadRow: 42 }, // ⑨ 18:00～19:00 (T)
  { colStart: 26, headerRow: 41, colHeadRow: 42 }, // ⑩ 19:00～20:00 (Z)
];

function toExcelTimeSerial(mins) {
  if (typeof mins !== "number" || Number.isNaN(mins) || mins < 0) return null;
  return mins / 1440;
}

function colLetter(col1) {
  let n = col1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export default async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  try {
    const { passcode, sheetName = "1220", displayDate = "", buckets = [] } = await req.json();

    const expectedPasscode = process.env.APP_PASSCODE;
    if (expectedPasscode && passcode !== expectedPasscode) {
      return new Response(JSON.stringify({ error: "合言葉が違います" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const templatePath = path.resolve(process.cwd(), "template.xlsx");
    const templateBuffer = await fs.readFile(templatePath);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(templateBuffer);

    const ws = workbook.getWorksheet("TEMPLATE") || workbook.worksheets[0];
    const safeSheetName = String(sheetName || "1220").slice(0, 31);
    ws.name = safeSheetName;

    // 日程表記（C4）
    const formattedDate =
      displayDate ||
      (safeSheetName.length === 4
        ? `${safeSheetName.slice(0, 2)}/${safeSheetName.slice(2, 4)}`
        : safeSheetName);
    ws.getCell("C4").value = formattedDate;

    const stayRanges = [];

    SLOTS_META.forEach((meta, sIdx) => {
      const items = Array.isArray(buckets[sIdx]) ? buckets[sIdx].slice(0, 30) : [];
      const dataStart = meta.colHeadRow + 1;
      const dataEnd = dataStart + 29;
      const avgRow = meta.colHeadRow + 31; // 38 または 73

      const noCol = meta.colStart;
      const distCol = meta.colStart + 1;
      const collCol = meta.colStart + 2;
      const stayCol = meta.colStart + 3;
      const noteCol = meta.colStart + 4;

      const distLetter = colLetter(distCol);
      const collLetterStr = colLetter(collCol);
      const stayLetter = colLetter(stayCol);

      for (let i = 0; i < 30; i++) {
        const r = dataStart + i;
        const item = items[i];

        ws.getCell(r, noCol).value = i + 1;

        if (item) {
          const distSerial = toExcelTimeSerial(item.distMins);
          const collSerial = toExcelTimeSerial(item.collMins);

          const distCell = ws.getCell(r, distCol);
          const collCell = ws.getCell(r, collCol);
          const stayCell = ws.getCell(r, stayCol);
          const noteCell = ws.getCell(r, noteCol);

          distCell.value = distSerial;
          distCell.numFmt = "h:mm";

          collCell.value = collSerial;
          collCell.numFmt = "h:mm";

          stayCell.value = { formula: `${collLetterStr}${r}-${distLetter}${r}` };
          stayCell.numFmt = "h:mm:ss";

          noteCell.value = item.note || "";
        } else {
          ws.getCell(r, distCol).value = null;
          ws.getCell(r, collCol).value = null;
          ws.getCell(r, stayCol).value = 0;
          ws.getCell(r, stayCol).numFmt = "h:mm:ss";
          ws.getCell(r, noteCol).value = null;
        }
      }

      const range = `${stayLetter}${dataStart}:${stayLetter}${dataEnd}`;
      stayRanges.push(range);

      const avgCell = ws.getCell(avgRow, stayCol);
      avgCell.value = { formula: `IFERROR(AVERAGEIF(${range},">0"),0)` };
      avgCell.numFmt = "h:mm:ss";
    });

    // 1日平均（E76）
    const sumExpr = stayRanges.map((r) => `SUM(${r})`).join("+");
    const cntExpr = stayRanges.map((r) => `COUNTIF(${r},">0")`).join("+");
    const dailyAvgCell = ws.getCell("E76");
    dailyAvgCell.value = { formula: `IF((${cntExpr})=0,0,(${sumExpr})/(${cntExpr}))` };
    dailyAvgCell.numFmt = "h:mm:ss";

    const outBuffer = await workbook.xlsx.writeBuffer();
    const fileName = encodeURIComponent(`ショップ滞留時間検証_${safeSheetName}.xlsx`);

    return new Response(outBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${fileName}`,
      },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message || "Excel生成エラー" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
