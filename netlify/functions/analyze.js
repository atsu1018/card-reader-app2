export async function handler(event) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method Not Allowed" }) };
  }

  try {
    const { passcode, imageBase64, mimeType, fileName } = JSON.parse(event.body || "{}");
    const expectedPasscode = (process.env.APP_PASSCODE || "").trim();

    if (expectedPasscode && (passcode || "").trim() !== expectedPasscode) {
      return { statusCode: 401, body: JSON.stringify({ error: "合言葉が違います" }) };
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return { statusCode: 500, body: JSON.stringify({ error: "GEMINI_API_KEY が未設定です" }) };
    }

    const prompt = [
      "画像に写っているすべての滞留時間カードを読み取ってください。",
      "1枚の画像に複数枚のカードが並んでいても、除外せずすべて抽出してください。",
      "各カードについて、上側の手書き時刻を distribution_time（HH:MM）、下側の手書き時刻を collection_time（HH:MM）としてください。",
      "判読できないカードがある場合は readable: false にして note に理由を書いてください。",
      '必ず次のJSON形式のみで返答してください: {"items":[{"readable":true,"distribution_time":"17:10","collection_time":"18:25","note":""}]}',
    ].join("\n");

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType || "image/jpeg", data: imageBase64 } },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
          },
        }),
      }
    );

    const raw = await response.json();
    if (!response.ok) {
      return {
        statusCode: response.status,
        body: JSON.stringify({ error: raw?.error?.message || "Gemini API error" }),
      };
    }

    const text = raw?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = JSON.parse(text);
    const items = Array.isArray(parsed.items) ? parsed.items : [];

    // 既存フロントとの互換性用に先頭要素も残しつつ items を返す
    const first = items[0] || { readable: false, distribution_time: null, collection_time: null, note: "未検出" };
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileName,
        items,
        readable: Boolean(first.readable),
        distribution_time: first.distribution_time ?? null,
        collection_time: first.collection_time ?? null,
        note: first.note || "",
      }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: err.message || "サーバーエラー" }),
    };
  }
}
