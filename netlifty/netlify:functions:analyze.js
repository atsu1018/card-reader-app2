export default async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  try {
    const body = await req.json();
    const { passcode, imageBase64, mimeType, fileName } = body;

    // 1. 合言葉チェック
    const expectedPasscode = process.env.APP_PASSCODE;
    if (expectedPasscode && passcode !== expectedPasscode) {
      return new Response(JSON.stringify({ error: "合言葉が違います" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    // 2. APIキー確認
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return new Response(JSON.stringify({ error: "サーバー側にAPIキーが設定されていません" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    // 3. モデル名（環境変数で差し替え可能）
    const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const prompt = `
この画像には時間記録カードが写っています。
以下のルールで時刻を読み取り、必ずJSONのみで返してください。

- 配付時間 (distribution_time): カードの【上側】に記載されている時刻（HH:MM形式、24時間表記）
- 回収時間 (collection_time): カードの【下側】に記載されている時刻（HH:MM形式、24時間表記）
- 不明瞭でどちらか一方でも正確に読み取れない場合は readable を false にし、時刻は null にしてください。
- 読み取れた場合は readable を true にしてください。
- 備考 (note): 読み取りの補足や判読しにくかった点があれば短く記載（なければ空文字）。
`.trim();

    const payload = {
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inline_data: {
                mime_type: mimeType || "image/jpeg",
                data: imageBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            readable: { type: "BOOLEAN" },
            distribution_time: { type: "STRING", nullable: true },
            collection_time: { type: "STRING", nullable: true },
            note: { type: "STRING" },
          },
          required: ["readable", "distribution_time", "collection_time"],
        },
        temperature: 0,
      },
    };

    // 4. Gemini API呼び出し
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text();
      return new Response(
        JSON.stringify({ error: `Gemini APIエラー (${res.status})`, detail: errText }),
        { status: res.status, headers: { "Content-Type": "application/json" } }
      );
    }

    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      return new Response(JSON.stringify({ error: "APIから空のレスポンスが返りました" }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    }

    const parsed = JSON.parse(text);
    return new Response(JSON.stringify({ ...parsed, fileName }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message || "Internal Error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
