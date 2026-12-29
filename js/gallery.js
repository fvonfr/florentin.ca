(() => {
  const links = [...document.querySelectorAll('.container a[href]')].filter(a => a.querySelector('img') && /\.(?:jpe?g|png|webp|gif|avif)(?:[?#].*)?$/i.test(a.href));
  if (!links.length || !('showModal' in HTMLDialogElement.prototype)) return;
  const dlg = document.createElement('dialog');
  dlg.className = 'photo-lightbox';
  dlg.setAttribute('aria-label','Photo viewer');
  dlg.innerHTML = '<div style="display:flex;justify-content:flex-end;margin-bottom:.65rem"><button class="lightbox-close" type="button" aria-label="Close photo viewer">Close ×</button></div><img alt=""><div class="lightbox-controls"><button type="button" data-prev aria-label="Previous photo">← Previous</button><span class="lightbox-caption" aria-live="polite"></span><button type="button" data-next aria-label="Next photo">Next →</button></div>';
  document.body.appendChild(dlg);
  let i = 0, opener;
  const img = dlg.querySelector('img');
  function show(index) {
    i = (index + links.length) % links.length;
    const a = links[i], thumb = a.querySelector('img');
    img.src = a.href;
    img.alt = thumb.alt || '';
    dlg.querySelector('.lightbox-caption').textContent = (thumb.alt || 'Photo') + ' · ' + (i + 1) + ' / ' + links.length;
  }
  links.forEach((a,index) => a.addEventListener('click', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault(); opener = a; show(index); dlg.showModal(); dlg.querySelector('.lightbox-close').focus();
  }));
  dlg.querySelector('.lightbox-close').addEventListener('click',()=>dlg.close());
  dlg.querySelector('[data-prev]').addEventListener('click',()=>show(i-1));
  dlg.querySelector('[data-next]').addEventListener('click',()=>show(i+1));
  dlg.addEventListener('keydown', e => { if(e.key === 'ArrowLeft'){e.preventDefault();show(i-1)} else if(e.key === 'ArrowRight'){e.preventDefault();show(i+1)} });
  dlg.addEventListener('click', e=>{if(e.target===dlg) dlg.close()});
  dlg.addEventListener('close',()=>{img.removeAttribute('src');opener?.focus()});
})();