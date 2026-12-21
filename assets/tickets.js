(function () {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');
  const form = document.querySelector('#invite-form');
  const invite = document.querySelector('#invite-view');
  const confirmed = document.querySelector('#confirmed-view');
  const soldOut = document.querySelector('#sold-out-view');
  if (!form) return;
  // La página de invitación nunca se utiliza como landing pública. Sin un
  // token personal no se muestra información del evento ni el formulario.
  if (!token) {
    window.location.replace('https://majlis.es/');
    return;
  }

  function shortDate(value) {
    const match = String(value || '').match(/(\d{1,2})\s+de\s+([a-záéíóúñ]+)\s+de\s+(\d{4})/i);
    return match ? `${match[1]} ${match[2].slice(0, 3)} ${match[3]}` : value;
  }

  function showConfirmed(invitation) {
    document.querySelector('#ticket-name').textContent = `${invitation.firstName} ${invitation.lastName}`;
    if (invitation.ticket && token) {
      document.querySelector('#ticket-code').textContent = invitation.ticket.code;
      document.querySelector('#ticket-number').textContent = `Nº ${invitation.number || invitation.ticket.code.split('-').pop()}`;
      document.querySelector('#ticket-qr').src = `api/invitations/${encodeURIComponent(token)}/ticket-qr.png`;
    }
    const event = invitation.event || {};
    document.querySelector('#ticket-date').textContent = shortDate(event.date);
    document.querySelector('#ticket-time').textContent = String(event.time || '').split(/\s*[-–]\s*/)[0];
    document.querySelector('#ticket-venue').textContent = String(event.venue || '').replace(/\s+Madrid$/i, '');
    document.querySelector('#ticket-address').textContent = String(event.address || '').replace(/,?\s*\d{5}\s+[^,]+$/i, '');
    confirmed.querySelector('.lead').innerHTML = 'Esta es tu entrada oficial. Puedes descargar exactamente la misma versión en PDF.';
    invite.hidden = true;
    confirmed.hidden = false;
    const preview = document.querySelector('#official-ticket-preview');
    if (preview && token) {
      preview.hidden = false;
      document.querySelector('#ticket-pdf-preview').src = `api/invitations/${encodeURIComponent(token)}/ticket.pdf?preview=1`;
    }
    confirmed.querySelector('.ticket').hidden = Boolean(preview && token);
    confirmed.querySelector('.ticket-actions').hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showSoldOut() {
    invite.hidden = true;
    confirmed.hidden = true;
    if (soldOut) soldOut.hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function fetchInvitation() {
    if (!token) return null;
    const response = await fetch(`api/invitations/${encodeURIComponent(token)}`, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('No encontramos esta invitación.');
    return response.json();
  }

  function configureTopics(invitation) {
    const field = document.querySelector('#topic-fields');
    const pending = document.querySelector('#topic-pending');
    const selects = [form.elements.topicFirst, form.elements.topicSecond, form.elements.topicThird];
    const topics = Array.isArray(invitation.event.topics) ? invitation.event.topics : [];
    const preferences = Array.isArray(invitation.topicPreferences) ? invitation.topicPreferences : [];
    if (!field || !pending || selects.some(function (select) { return !select; })) return;
    if (!topics.length) {
      field.hidden = true;
      pending.hidden = false;
      selects.forEach(function (select) { select.required = false; });
      return;
    }
    selects.forEach(function (select, index) {
      select.innerHTML = '<option value="" disabled>Elige un tema</option>';
      topics.forEach(function (topic) {
        const option = document.createElement('option');
        option.value = topic;
        option.textContent = topic;
        select.appendChild(option);
      });
      select.value = preferences[index] || '';
      select.required = true;
    });
    function preventRepeats() {
      const chosen = selects.map(function (select) { return select.value; }).filter(Boolean);
      selects.forEach(function (select) {
        Array.from(select.options).forEach(function (option) {
          option.disabled = Boolean(option.value) && option.value !== select.value && chosen.includes(option.value);
        });
      });
    }
    selects.forEach(function (select) { select.addEventListener('change', preventRepeats); });
    preventRepeats();
    field.hidden = false;
    pending.hidden = true;
  }

  async function waitForConfirmation() {
    try {
      const invitation = await fetchInvitation();
      if (invitation && invitation.status === 'paid') return showConfirmed(invitation);
      setTimeout(waitForConfirmation, 2200);
    } catch (error) {
      console.error(error);
    }
  }

  if (token && params.get('payment') === 'success') {
    invite.hidden = true;
    confirmed.hidden = false;
    confirmed.querySelector('.lead').innerHTML = 'Estamos confirmando tu aportación con Stripe. Esta página se actualizará automáticamente en unos segundos.';
    confirmed.querySelector('.ticket').hidden = true;
    confirmed.querySelector('.ticket-actions').hidden = true;
    waitForConfirmation();
  } else if (token) {
    fetchInvitation().then(function (invitation) {
      if (!invitation) return;
      form.elements.firstName.value = invitation.firstName;
      form.elements.lastName.value = invitation.lastName;
      form.elements.email.value = invitation.email || '';
      form.elements.phone.value = invitation.phone || '';
      form.elements.otherTopics.value = invitation.otherTopics || '';
      form.elements.expectations.value = invitation.expectations || '';
      const consent = invitation.photoVideoConsent === true ? 'yes' : invitation.photoVideoConsent === false ? 'no' : '';
      if (consent) form.querySelector(`input[name="photoVideoConsent"][value="${consent}"]`).checked = true;
      form.elements.allergies.value = invitation.allergies || '';
      configureTopics(invitation);
      if (invitation.status === 'paid') showConfirmed(invitation);
    }).catch(function (error) {
      console.error(error);
      // Un enlace eliminado, caducado o inventado no debe mostrar la página privada.
      window.location.replace('https://majlis.es/');
    });
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (!form.reportValidity()) return;
    if (token) {
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      button.textContent = 'Abriendo aportación segura…';
      const data = new FormData(form);
      fetch(`api/invitations/${encodeURIComponent(token)}/checkout`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ firstName: data.get('firstName'), lastName: data.get('lastName'), email: data.get('email'), phone: data.get('phone'), topicPreferences: [data.get('topicFirst'), data.get('topicSecond'), data.get('topicThird')], otherTopics: data.get('otherTopics'), expectations: data.get('expectations'), photoVideoConsent: data.get('photoVideoConsent') === 'yes', allergies: data.get('allergies') }) })
        .then(function (response) { return response.json().then(function (body) { if (!response.ok) throw new Error(body.error || 'No se pudo abrir Stripe.'); return body; }); })
        .then(function (body) { window.location.assign(body.checkoutUrl); })
        .catch(function (error) {
          button.disabled = false;
          button.innerHTML = 'Confirmar aportación <span aria-hidden="true">→</span>';
          if (/plazas para este encuentro ya están cubiertas/i.test(error.message)) return showSoldOut();
          alert(error.message);
        });
      return;
    }
    const data = new FormData(form);
    showConfirmed({ firstName: data.get('firstName').trim(), lastName: data.get('lastName').trim() });
  });

  ['download', 'save-qr'].forEach(function (id) {
    const button = document.getElementById(id);
    if (button) button.addEventListener('click', function () {
      if (!token) return;
      const file = id === 'download' ? 'ticket.pdf' : 'ticket-qr.png';
      const link = document.createElement('a');
      link.href = `api/invitations/${encodeURIComponent(token)}/${file}`;
      link.download = '';
      document.body.appendChild(link);
      link.click();
      link.remove();
    });
  });

  const calendar = document.getElementById('calendar');
  if (calendar) calendar.addEventListener('click', function () {
    const contents = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Majlis//Tickets//ES',
      'BEGIN:VEVENT', 'UID:majlis-segunda-mesa-demo@majlis.es',
      'DTSTAMP:20261124T120000Z', 'DTSTART:20261226T090000Z',
      'DTEND:20261226T123000Z', 'SUMMARY:Segunda Mesa de Majlis - Madrid',
      'LOCATION:Talent Garden Madrid\\, C. de Juan de Mariana\\, 15\\, Arganzuela\\, 28045 Madrid',
      'DESCRIPTION:Tu entrada personal de Majlis. Lleva tu QR para acceder.',
      'END:VEVENT', 'END:VCALENDAR', ''
    ].join('\r\n');
    const file = new Blob([contents], { type: 'text/calendar;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'segunda-mesa-majlis.ics';
    link.click();
    URL.revokeObjectURL(link.href);
  });
}());
