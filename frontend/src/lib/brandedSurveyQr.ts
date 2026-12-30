import QRCode from "qrcode";
import { API_ORIGIN } from "@/lib/config";

function loadLogo(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (!source.startsWith("data:")) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Logo could not be loaded"));
    image.src = /^\/?uploads\//.test(source) ? `${API_ORIGIN}/${source.replace(/^\/+/, "")}` : source;
  });
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function drawShuleCloudMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  roundedRect(ctx, x, y, size, size, 9);
  ctx.fillStyle = "#202b3b";
  ctx.fill();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = Math.max(2, size * 0.055);
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x + size * 0.2, y + size * 0.39);
  ctx.lineTo(x + size * 0.5, y + size * 0.25);
  ctx.lineTo(x + size * 0.8, y + size * 0.39);
  ctx.lineTo(x + size * 0.5, y + size * 0.53);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + size * 0.31, y + size * 0.46);
  ctx.lineTo(x + size * 0.31, y + size * 0.62);
  ctx.quadraticCurveTo(x + size * 0.5, y + size * 0.76, x + size * 0.69, y + size * 0.62);
  ctx.lineTo(x + size * 0.69, y + size * 0.46);
  ctx.stroke();
}

/** Makes a high error-correction QR and places the school logo in a protected white center badge. */
export async function createBrandedSurveyQr(url: string, logoUrl?: string | null, size = 360): Promise<string> {
  const dataUrl = await QRCode.toDataURL(url, {
    width: size,
    margin: 2,
    errorCorrectionLevel: "H",
    color: { dark: "#182b49", light: "#ffffff" },
  });
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return dataUrl;
  const qr = await loadLogo(dataUrl);
  context.drawImage(qr, 0, 0, size, size);

  const badgeSize = Math.round(size * 0.24);
  const badgeX = Math.round((size - badgeSize) / 2);
  const badgeY = badgeX;
  roundedRect(context, badgeX - 7, badgeY - 7, badgeSize + 14, badgeSize + 14, 16);
  context.fillStyle = "#ffffff";
  context.fill();

  let logo: HTMLImageElement | null = null;
  if (logoUrl) {
    try { logo = await loadLogo(logoUrl); } catch { logo = null; }
  }
  if (logo) {
    const inset = Math.round(badgeSize * 0.1);
    const innerSize = badgeSize - inset * 2;
    const ratio = Math.min(innerSize / logo.naturalWidth, innerSize / logo.naturalHeight);
    const width = logo.naturalWidth * ratio;
    const height = logo.naturalHeight * ratio;
    context.save();
    roundedRect(context, badgeX, badgeY, badgeSize, badgeSize, 10);
    context.clip();
    context.drawImage(logo, badgeX + (badgeSize - width) / 2, badgeY + (badgeSize - height) / 2, width, height);
    context.restore();
  } else {
    drawShuleCloudMark(context, badgeX + badgeSize * 0.1, badgeY + badgeSize * 0.1, badgeSize * 0.8);
  }
  try { return canvas.toDataURL("image/png"); } catch { return dataUrl; }
}

