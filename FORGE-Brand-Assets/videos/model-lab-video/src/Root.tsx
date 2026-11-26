import React from 'react';
import { Composition, continueRender, delayRender, staticFile } from 'remotion';
import { ModelLab } from './ModelLab';
import { DURATION } from './timeline';
import { FPS } from './track';

// Load the site's typefaces (Geist / Geist Mono, variable) before any frame renders.
const fontHandle = delayRender('fonts');
Promise.all([
  new FontFace('Geist', `url(${staticFile('fonts/Geist.woff2')}) format('woff2')`, { weight: '100 900' }).load(),
  new FontFace('Geist Mono', `url(${staticFile('fonts/GeistMono.woff2')}) format('woff2')`, { weight: '100 900' }).load(),
])
  .then((faces) => { faces.forEach((f) => document.fonts.add(f)); continueRender(fontHandle); })
  .catch((err) => { console.error(err); continueRender(fontHandle); });

export const Root: React.FC = () => (
  <Composition id="ModelLab" component={ModelLab} durationInFrames={DURATION} fps={FPS} width={1920} height={1080} defaultProps={{ bgm: true }} />
);
