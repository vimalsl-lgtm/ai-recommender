(() => {
  const form = document.getElementById('recommend-form');
  const preferencesInput = document.getElementById('preferences');
  const categoryInput = document.getElementById('category');
  const chipRow = document.getElementById('category-chips');
  const charCount = document.getElementById('char-count');
  const submitBtn = document.getElementById('submit-btn');
  const formError = document.getElementById('form-error');

  const resultsSection = document.getElementById('results-section');
  const streamOutput = document.getElementById('stream-output');
  const streamStatus = document.getElementById('stream-status-text');
  const pulseDot = document.querySelector('.pulse-dot');

  // ---- Category chip selection ----
  chipRow.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    chipRow.querySelectorAll('.chip').forEach((c) => {
      c.classList.remove('is-selected');
      c.setAttribute('aria-pressed', 'false');
    });
    chip.classList.add('is-selected');
    chip.setAttribute('aria-pressed', 'true');
    categoryInput.value = chip.dataset.value;
  });

  // ---- Char counter ----
  preferencesInput.addEventListener('input', () => {
    charCount.textContent = preferencesInput.value.length;
  });

  // ---- Minimal markdown-ish renderer for **bold** during streaming ----
  // Keeps things safe: escapes HTML first, then re-introduces <strong> for **text**.
  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function renderMarkdownLite(raw) {
    let html = escapeHtml(raw);
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    return html;
  }

  function setLoading(isLoading) {
    submitBtn.disabled = isLoading;
    submitBtn.classList.toggle('is-loading', isLoading);
    submitBtn.querySelector('.btn-label').textContent = isLoading
      ? 'Converging…'
      : 'Converge on recommendations';
  }

  function showError(message) {
    formError.textContent = message;
    formError.hidden = false;
  }

  function clearError() {
    formError.hidden = true;
    formError.textContent = '';
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError();

    const preferences = preferencesInput.value.trim();
    const category = categoryInput.value;

    if (preferences.length < 3) {
      showError('Tell Compass a bit more about what you like.');
      return;
    }

    setLoading(true);
    resultsSection.hidden = false;
    streamOutput.textContent = '';
    streamStatus.textContent = 'Converging…';
    pulseDot.classList.remove('is-done');
    resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

    // Add a blinking cursor node while streaming
    const cursor = document.createElement('span');
    cursor.className = 'cursor';
    streamOutput.appendChild(cursor);

    let fullText = '';

    try {
      const response = await fetch('/api/recommend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, preferences }),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `Request failed (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        // SSE messages are separated by a blank line
        const parts = buffer.split('\n\n');
        buffer = parts.pop(); // last (possibly incomplete) chunk stays in buffer

        for (const part of parts) {
          const lines = part.split('\n');
          let event = 'message';
          let dataStr = '';
          for (const line of lines) {
            if (line.startsWith('event: ')) event = line.slice(7).trim();
            if (line.startsWith('data: ')) dataStr += line.slice(6);
          }
          if (!dataStr) continue;

          let data;
          try {
            data = JSON.parse(dataStr);
          } catch {
            continue;
          }

          if (event === 'chunk' && data.text) {
            fullText += data.text;
            streamOutput.innerHTML = renderMarkdownLite(fullText);
            streamOutput.appendChild(cursor);
          } else if (event === 'error') {
            throw new Error(data.message || 'Something went wrong.');
          } else if (event === 'done') {
            streamStatus.textContent = 'Converged';
            pulseDot.classList.add('is-done');
            cursor.remove();
          }
        }
      }

      if (!fullText) {
        throw new Error('No response received. Please try again.');
      }
    } catch (err) {
      console.error(err);
      cursor.remove();
      streamStatus.textContent = 'Something interrupted the signal';
      showError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  });
})();
