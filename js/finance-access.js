/* O link só aparece após revalidação no backend sintético. */
(async () => {
    const link = document.getElementById('finance-nav');
    if (!link || !session.clinicToken) return;
    try {
        const cap = await apiRequest('/financeiro/v1/capacidade');
        link.hidden = cap.autorizado !== true || cap.ambiente !== 'sintetico';
    } catch { link.hidden = true; }
})();
