import { CanvasTexture, SRGBColorSpace } from "three";

const W = 640;
const H = 410;

function canvas(width: number, height: number) {
  const image = document.createElement("canvas");
  image.width = width;
  image.height = height;
  return image;
}

/** Both states use the same exposure and crop so the moving wipe stays registered. */
export function createDisplayPair(footage: HTMLImageElement, roll: number) {
  const low = canvas(34, 19);
  low.getContext("2d")!.drawImage(footage, 0, 0, low.width, low.height);
  function display(clean: boolean) {
    const sheet = canvas(W, H);
    const ctx = sheet.getContext("2d")!;
    ctx.fillStyle = "#171321";
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = clean;
    ctx.drawImage(clean ? footage : low, 8, 8, W - 16, 344);
    if (!clean) {
      ctx.fillStyle = "#30213a30";
      for (let y = 8; y < 352; y += 6) ctx.fillRect(8, y, W - 16, 2);
    }
    ctx.fillStyle = clean ? "#ffc2dc" : "#cfb7fa";
    ctx.beginPath();
    ctx.arc(28, 380, 6, 0, 2 * Math.PI);
    ctx.fill();
    ctx.font = "600 19px monospace";
    ctx.fillText(clean ? "OUTPUT  /  2×" : "SOURCE  /  1×", 48, 387);
    ctx.textAlign = "right";
    ctx.fillText("FRAME  0" + roll, W - 22, 387);
    const texture = new CanvasTexture(sheet);
    texture.colorSpace = SRGBColorSpace;
    return texture;
  }
  return { source: display(false), output: display(true) };
}
