(function () {
  const unlock = document.querySelector('#unlock');
  const scanner = document.querySelector('#scanner');
  const unlockForm = document.querySelector('#unlock-form');
  const manualForm = document.querySelector('#manual-form');
  const result = document.querySelector('#result');
  const status = document.querySelector('#camera-status');
  const video = document.querySelector('#camera');
  let accessCode = '';
  let detector;
  let scanning = false;
  let stream;

  function showResult(type, title, detail) {
    result.hidden = false;
    // Los datos del asistente vienen de una invitación y nunca deben
    // interpretarse como HTML en el dispositivo de acceso.
    const allowedTypes = new Set(['admitted', 'already_used', 'error']);
    result.className = `result ${allowedTypes.has(type) ? type : 'error'}`;
    const heading = document.createElement('h2');
    heading.textContent = String(title || '');
    const message = document.createElement('p');
    message.textContent = String(detail || '');
    result.replaceChildren(heading, message);
  }

  async function validate(qr) {
    if (scanning) return;
    scanning = true;
    try {
      const response = await fetch('api/check-in', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessCode}` }, body: JSON.stringify({ qr }) });
      const body = await response.json();
      if (response.ok && body.result === 'admitted') {
        showResult('admitted', 'Entrada válida', `${body.attendee} · ${body.ticketCode}`);
      } else if (response.status === 409 && body.result === 'already_used') {
        showResult('already_used', 'Entrada ya utilizada', `${body.attendee} · utilizada ${new Date(body.checkedInAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`);
      } else {
        showResult('error', 'No se admite', body.error || 'No se ha podido validar esta entrada.');
      }
    } catch (_) {
      showResult('error', 'Sin conexión', 'No se ha podido contactar con el servidor de entradas.');
    } finally {
      setTimeout(function () { scanning = false; }, 1200);
    }
  }

  async function scanFrame() {
    if (!detector || !video.videoWidth || scanning) return requestAnimationFrame(scanFrame);
    try {
      const codes = await detector.detect(video);
      if (codes.length) validate(codes[0].rawValue);
    } catch (_) {}
    requestAnimationFrame(scanFrame);
  }

  async function startCamera() {
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
      status.textContent = 'La cámara no está disponible en este dispositivo. Usa la validación manual.';
      return;
    }
    try {
      detector = new BarcodeDetector({ formats: ['qr_code'] });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = stream;
      await video.play();
      status.textContent = 'Apunta la cámara al QR de la entrada.';
      requestAnimationFrame(scanFrame);
    } catch (_) {
      status.textContent = 'No se ha podido abrir la cámara. Revisa los permisos o usa la validación manual.';
    }
  }

  unlockForm.addEventListener('submit', function (event) {
    event.preventDefault();
    accessCode = document.querySelector('#access-code').value;
    if (!accessCode) return;
    unlock.hidden = true;
    scanner.hidden = false;
    startCamera();
  });

  manualForm.addEventListener('submit', function (event) {
    event.preventDefault();
    const input = document.querySelector('#manual-qr');
    validate(input.value);
    input.select();
  });

  window.addEventListener('pagehide', function () { stream?.getTracks().forEach(function (track) { track.stop(); }); });
}());
