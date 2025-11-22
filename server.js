// server.js
// 本地 Node.js 服务器：托管静态页面 + 调用 Seedream 图生图-多参考图生成单张图
// 如果调用失败，会自动降级为随机占位图，前端流程不会中断。

const express = require("express");
const path = require("path");
const cors = require("cors");
const dotenv = require("dotenv");

dotenv.config(); // 读取 .env

const app = express();
const PORT = 3000;

// 从环境变量中读取 Seedream 配置
const DOUBAO_API_KEY = process.env.DOUBAO_API_KEY || "";
const DOUBAO_BASE_URL =
  process.env.DOUBAO_BASE_URL ||
  "https://ark.cn-beijing.volces.com/api/v3/images/generations";
const DOUBAO_MODEL_ID =
  process.env.DOUBAO_MODEL_ID || "seedream-4-0-250828";

// ✅ 使用你上传到服务器的男装 / 女装模版图
const BOY_COSTUME_URL = "https://7s.cx/xftn/boy.jpg";
const GIRL_COSTUME_URL = "https://7s.cx/xftn/girl.jpg";

app.use(cors());

app.use(
  express.json({
    limit: "20mb",
  })
);

// 静态文件：index.html 等
app.use(express.static(path.join(__dirname)));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/api/ping", (req, res) => {
  res.json({ message: "pong", time: new Date().toISOString() });
});

// 构造 Prompt：包含“保留小朋友脸 + 大唐盛世 + 服装参考图”
function buildPrompt(gender, note) {
  const isGirl = gender === "girl";
  const costumeUrl = isGirl ? GIRL_COSTUME_URL : BOY_COSTUME_URL;

  const basePart = isGirl
    ? "a kindergarten girl, keep the same child face as the input photo, wearing magnificent Tang dynasty princess costume, standing in a festive New Year studio background, rich details, soft lighting, 1:1"
    : "a kindergarten boy, keep the same child face as the input photo, wearing heroic Tang dynasty general armor, standing in a festive New Year studio background, rich details, soft lighting, 1:1";

  const chineseHint = isGirl
    ? "中国唐风公主冬季唐装，小女孩，幸福童年幼儿园主题，喜庆但不过分花哨，适合照片印刷。"
    : "中国唐风小将军冬季唐装，小男孩，幸福童年幼儿园主题，喜庆但不过分花哨，适合照片印刷。";

  const costumeHint = `Clothes and overall style should follow this reference costume image: ${costumeUrl}. 请参考该服装模版图片的服饰样式与配色，为小朋友换装。`;

  const extra = note ? ` 额外细节：${note}` : "";

  return `${basePart}. ${chineseHint}. ${costumeHint}.${extra}`;
}

// 统一的降级函数：出错时返回随机图
function respondWithFallback(res, errMsg) {
  console.warn("使用随机占位图返回。原因：", errMsg || "未说明");
  return res.json({
    success: false,
    fakeImageUrl: "https://picsum.photos/1200/1200",
    usingDoubao: false,
    error: errMsg || "",
  });
}

// 核心：图生图-多参考图生成单张图
app.post("/api/generate", async (req, res) => {
  const { image, gender, note } = req.body || {};

  console.log("收到 /api/generate 请求");
  console.log("gender:", gender);
  console.log("note:", note);
  console.log("是否上传了图片:", !!image);

  const prompt = buildPrompt(gender || "boy", note || "");

  if (!DOUBAO_API_KEY || !DOUBAO_BASE_URL) {
    return respondWithFallback(res, "未配置 Doubao API_KEY 或 BASE_URL");
  }

  const isGirl = gender === "girl";
  const costumeUrl = isGirl ? GIRL_COSTUME_URL : BOY_COSTUME_URL;

  // image 数组：第 1 个是上传的小朋友图（当前为 base64 字符串），第 2 个是服装模版图 URL
  const imageArray = [];
  if (image) {
    imageArray.push(image); // 目前是 base64，将来如需 URL 可再调整
  }
  imageArray.push(costumeUrl);

  const body = {
    model: DOUBAO_MODEL_ID,
    prompt,
    image: imageArray,
    sequential_image_generation: "disabled",
    response_format: "b64_json", // 方便前端直接显示
    size: "4K",
    stream: false,
    watermark: false,
  };

  try {
    console.log("即将请求 Seedream 4.0，URL:", DOUBAO_BASE_URL);

    const response = await fetch(DOUBAO_BASE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${DOUBAO_API_KEY}`,
      },
      body: JSON.stringify(body),
    });

    const text = await response.text();

    if (!response.ok) {
      console.error("Seedream API HTTP 错误：", response.status, text);
      return respondWithFallback(
        res,
        `Doubao API 调用失败，HTTP 状态：${response.status}`
      );
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      console.error("返回结果不是合法 JSON：", text);
      return respondWithFallback(res, "Doubao 返回非 JSON 数据");
    }

    const b64 =
      data?.data?.[0]?.b64_json || data?.data?.[0]?.b64_image || null;

    if (!b64) {
      console.error("Doubao 返回结果中没有找到 base64 字段：", data);
      return respondWithFallback(res, "Doubao 返回数据不包含图像内容");
    }

    const dataUrl = `data:image/png;base64,${b64}`;

    res.json({
      success: true,
      fakeImageUrl: dataUrl,
      usingDoubao: true,
    });
  } catch (err) {
    console.error("调用 Doubao Seedream 出错：", err);
    return respondWithFallback(res, "网络错误或连接被重置");
  }
});

app.listen(PORT, () => {
  console.log(`本地服务器已启动：http://localhost:${PORT}`);
  if (!DOUBAO_API_KEY || !DOUBAO_BASE_URL) {
    console.warn(
      "提示：当前未配置完整的 Seedream API 信息，/api/generate 将始终返回随机图片占位。"
    );
  } else {
    console.log("已检测到 Seedream 配置，尝试调用真实接口；若失败会自动降级为随机图。");
    console.log("当前使用的模型 ID:", DOUBAO_MODEL_ID);
    console.log("男装模版图 URL:", BOY_COSTUME_URL);
    console.log("女装模版图 URL:", GIRL_COSTUME_URL);
  }
});