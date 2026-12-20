'use strict';
// Reads QR codes from camera frames off the main thread, so the camera preview stays smooth.
importScripts('/vendor/jsQR.min.js');   // jsQR (Apache-2.0), served from this site only
self.onmessage = e => {
  const { data, width, height } = e.data;
  let text = null;
  try { const r = self.jsQR(data, width, height, { inversionAttempts: 'attemptBoth' }); text = r ? r.data : null; } catch {}
  self.postMessage(text);
};
