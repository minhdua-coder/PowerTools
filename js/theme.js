// Chạy trước khi vẽ trang để không bị nháy sáng/tối.
try {
  const t = JSON.parse(localStorage.getItem('powertools.theme'));
  if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t;
} catch (e) { /* dùng theme hệ điều hành */ }
