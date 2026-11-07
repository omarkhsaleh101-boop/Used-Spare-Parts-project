import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

app.use((req, res, next) => {
  res.set('Cache-Control', 'no-cache');
  next();
});

// Explicit clean routes for marketplace pages
app.get(['/', '/index.html', '/home', '/home/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'home_page', 'code.html'));
});

app.get(['/listing', '/listing/', '/listing_page', '/listing_page/', '/parts', '/parts/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'listing_page', 'code.html'));
});

app.get(['/product', '/product/', '/product_info_page', '/product_info_page/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'product_info_page', 'code.html'));
});

app.get(['/login', '/login/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'login', 'code.html'));
});

app.get(['/account_access', '/account_access/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'account_access', 'code.html'));
});

app.get(['/buyer_account', '/buyer_account/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'buyer_account', 'code.html'));
});

app.get(['/seller_account', '/seller_account/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'seller_account', 'code.html'));
});

app.get(['/seller', '/seller/', '/seller_dashboard', '/seller_dashboard/', '/seller_orders', '/seller_orders/', '/seller_products', '/seller_products/'], (req, res) => {
  res.sendFile(path.join(__dirname, 'seller_dashboard', 'code.html'));
});

app.get(['/seller_product_creation', '/seller_product_creation/', '/seller/create'], (req, res) => {
  res.sendFile(path.join(__dirname, 'seller_product_creation', 'code.html'));
});

app.get(['/seller_product_import', '/seller_product_import/', '/seller/import'], (req, res) => {
  res.sendFile(path.join(__dirname, 'seller_product_import', 'code.html'));
});

app.get(['/firebase-client.js', '/login/firebase-client.js'], (req, res) => {
  res.sendFile(path.join(__dirname, 'firebase-client.js'));
});

app.get(['/seller-locale.js', '/login/seller-locale.js'], (req, res) => {
  res.sendFile(path.join(__dirname, 'seller-locale.js'));
});

// Static assets and fallback files
app.use(express.static(__dirname, { index: ['code.html', 'index.html'] }));

// Catch-all route to home page
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'home_page', 'code.html'));
});

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  app.listen(PORT, HOST, () => {
    console.log(`Server running at http://${HOST}:${PORT}`);
  });
}

export default app;
