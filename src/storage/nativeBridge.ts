/**
 * Unified Capacitor Native (iOS / Android) + Web Browser bridge for:
 * - Camera / Photo Gallery capture
 * - Native Share Sheet / File Export (.csv, .svg, .png, .py, .R)
 */

import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export function isNativeMobile(): boolean {
  return Capacitor.isNativePlatform();
}

/** Capture a photo via Capacitor Camera on iOS/Android, or file input on web */
export async function captureLabImage(
  source: 'camera' | 'gallery'
): Promise<string | null> {
  if (isNativeMobile()) {
    try {
      const photo = await Camera.getPhoto({
        quality: 92,
        allowEditing: true,
        resultType: CameraResultType.DataUrl,
        source:
          source === 'camera' ? CameraSource.Camera : CameraSource.Photos,
      });
      return photo.dataUrl ?? null;
    } catch {
      return null;
    }
  }

  // Web fallback: open native mobile/desktop file picker (with rear camera hint when source === 'camera')
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (source === 'camera') {
      input.setAttribute('capture', 'environment');
    }
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    };
    input.click();
  });
}

/** Share text file natively on iOS/Android (Share Sheet), or trigger browser download */
export async function exportTextFile(
  filename: string,
  content: string,
  mimeType: string
): Promise<void> {
  if (isNativeMobile()) {
    const written = await Filesystem.writeFile({
      path: filename,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    await Share.share({
      title: filename,
      url: written.uri,
      dialogTitle: `Share ${filename}`,
    });
    return;
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Export an SVG element as a publication-quality 3x DPI white-background PNG */
export async function exportSvgAsPng(
  svgMarkup: string,
  filename: string,
  width = 720,
  height = 460
): Promise<void> {
  const scale = 3;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve();
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });

  const dataUrl = canvas.toDataURL('image/png');

  if (isNativeMobile()) {
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const written = await Filesystem.writeFile({
      path: filename,
      data: base64,
      directory: Directory.Cache,
    });
    await Share.share({
      title: filename,
      url: written.uri,
      dialogTitle: `Share ${filename}`,
    });
    return;
  }

  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Generate a realistic synthetic printed lab readout photo for instant demo/testing */
export function generateDemoLabPhotoDataUrl(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 620;
  const ctx = canvas.getContext('2d')!;

  // Slight off-white paper background
  ctx.fillStyle = '#f8f7f2';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle horizontal notebook lines
  ctx.strokeStyle = '#d9e3f0';
  ctx.lineWidth = 1.5;
  for (let y = 140; y < 560; y += 64) {
    ctx.beginPath();
    ctx.moveTo(50, y);
    ctx.lineTo(910, y);
    ctx.stroke();
  }

  // Header & printed table
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 34px "Helvetica Neue", Arial, sans-serif';
  const rows = [
    ['Control', 'Treated', 'Vehicle'],
    ['4.12', '7.85', '4.30'],
    ['3.95', '8.14', '4.08'],
    ['4.41', '7.62', '4.22'],
    ['4.05', '8.40', '4.15'],
    ['4.28', '7.91', '4.36'],
  ];

  const colXs = [130, 420, 710];
  rows.forEach((row, rIdx) => {
    ctx.font =
      rIdx === 0
        ? 'bold 34px "Helvetica Neue", Arial, sans-serif'
        : '34px "Courier New", monospace';
    const y = 120 + rIdx * 64;
    row.forEach((cell, cIdx) => {
      ctx.fillText(cell, colXs[cIdx], y);
    });
  });

  return canvas.toDataURL('image/jpeg', 0.94);
}
