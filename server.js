require('dotenv').config();
const express = require('express');
const Stripe = require('stripe');
const cors = require('cors');
const path = require('path');
const nodemailer = require('nodemailer');

const app = express();
app.use(cors());

// Pour les webhooks, utiliser raw body
app.use('/webhook', express.raw({type: 'application/json'}));
// Pour les autres routes, utiliser JSON
app.use(express.json());

// Servir les fichiers statiques depuis le dossier parent
app.use(express.static(path.join(__dirname, '..')));

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

// Configuration email Gmail
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD
  }
});

// Test de la configuration email au démarrage
transporter.verify(function(error, success) {
  if (error) {
    console.log('❌ Erreur configuration email:', error);
  } else {
    console.log('✅ Configuration email OK');
  }
});

// Route de test
app.get('/test', (req, res) => {
  res.json({ 
    message: 'Backend fonctionne correctement!', 
    timestamp: new Date().toISOString(),
    email_user: process.env.EMAIL_USER,
    has_gmail_password: !!process.env.GMAIL_APP_PASSWORD,
    has_stripe_key: !!process.env.STRIPE_SECRET_KEY,
    has_webhook_secret: !!process.env.STRIPE_WEBHOOK_SECRET
  });
});

app.post('/create-checkout-session', async (req, res) => {
  const { items, customer } = req.body;

  try {
    const line_items = items.map(item => ({
      price_data: {
        currency: 'cad',
        product_data: {
          name: item.name,
          description: item.description || '',
        },
        unit_amount: Math.round(item.price * 100),
      },
      quantity: item.quantity,
    }));

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: line_items,
      mode: 'payment',
      customer_email: customer.email,
      metadata: {
        customer_data: JSON.stringify(customer),
        items_data: JSON.stringify(items)
      },
      success_url: 'https://futbolerovintageshop.netlify.app/success.html?session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'https://futbolerovintageshop.netlify.app/cancel.html',
    });

    res.json({ id: session.id });
  } catch (error) {
    console.error('Erreur création session:', error);
    res.status(500).json({ error: error.message });
  }
});

// WEBHOOK STRIPE PRINCIPAL
app.post('/webhook', (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;

  console.log('🔍 Webhook reçu');

  try {
    if (sig && sig !== 'manual_trigger') {
      // Webhook authentique de Stripe
      event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
      console.log('🔒 Webhook Stripe authentifié');
    } else {
      // Test manuel
      event = JSON.parse(req.body.toString());
      console.log('🧪 Test manuel détecté');
    }
  } catch (err) {
    console.error(`❌ Webhook Error: ${err.message}`);
    return res.status(200).send(`Webhook Error: ${err.message}`);
  }

  console.log('🔍 Type d événement:', event.type);
  
  // TRAITEMENT DES PAIEMENTS CONFIRMÉS
  if (event.type === 'checkout.session.completed') {
    console.log('✅ Paiement confirmé reçu');
    const session = event.data.object;
    console.log('📋 Session ID:', session.id);
    
    // Récupérer les données
    let customerData = {};
    let itemsData = [];
    
    try {
      if (session.metadata?.customer_data) {
        customerData = JSON.parse(session.metadata.customer_data);
        console.log('✅ Données client récupérées');
      }
      if (session.metadata?.items_data) {
        itemsData = JSON.parse(session.metadata.items_data);
        console.log('✅ Données articles récupérées:', itemsData.length, 'articles');
      }
    } catch (parseError) {
      console.error("❌ Erreur parsing metadata:", parseError);
    }

    // ENVOI EMAIL IMMÉDIAT
    envoyerEmailConfirmation(session, customerData, itemsData);
  }

  res.status(200).json({ received: true });
});

// FONCTION D'ENVOI EMAIL
async function envoyerEmailConfirmation(session, customerData, itemsData) {
  console.log('📤 Début envoi email...');
  
  // CRÉATION EMAIL
  let itemsHtml = '';
  let total = 0;
  
  itemsData.forEach(item => {
    total += item.price * item.quantity;
    const imageHtml = item.image ? 
      `<img src="${item.image}" alt="${item.name}" style="width: 80px; height: 80px; object-fit: cover; border-radius: 8px; border: 1px solid #ddd;">` : 
      '<span style="color: #999; font-style: italic;">Pas de photo</span>';
    
    itemsHtml += `
      <tr style="border-bottom: 1px solid #eee;">
        <td style="padding: 12px; text-align: center;">${imageHtml}</td>
        <td style="padding: 12px; font-weight: bold;">${item.name}</td>
        <td style="padding: 12px;">${item.size || 'N/A'}</td>
        <td style="padding: 12px;">${item.playerName || 'N/A'}</td>
        <td style="padding: 12px;">${item.playerNumber || 'N/A'}</td>
        <td style="padding: 12px; text-align: center;">${item.quantity}</td>
        <td style="padding: 12px; font-weight: bold; color: #198754;">${item.price.toFixed(2)} CAD</td>
      </tr>
    `;
  });

  const emailHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 800px; margin: 0 auto; background: #f8f9fa; padding: 20px;">
      <div style="background: white; padding: 30px; border-radius: 10px; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
        
        <h1 style="color: #198754; text-align: center; margin-bottom: 30px;">
          🎉 NOUVELLE COMMANDE FUTBOLERO !
        </h1>

        <div style="background: #e7f3ff; padding: 20px; border-radius: 8px; margin-bottom: 25px;">
          <h2 style="color: #0066cc; margin-top: 0;">👤 Informations Client</h2>
          <table style="width: 100%;">
            <tr><td style="padding: 5px 0;"><strong>Nom complet:</strong></td><td>${customerData.nom || ''} ${customerData.prenom || ''}</td></tr>
            <tr><td style="padding: 5px 0;"><strong>Email:</strong></td><td>${session.customer_email || 'Non fourni'}</td></tr>
            <tr><td style="padding: 5px 0;"><strong>Téléphone:</strong></td><td>${customerData.telephone || 'Non fourni'}</td></tr>
            <tr><td style="padding: 5px 0;"><strong>Adresse:</strong></td><td>${customerData.adresse || 'Non fournie'}</td></tr>
            <tr><td style="padding: 5px 0;"><strong>Code postal:</strong></td><td>${customerData.codepostal || 'Non fourni'}</td></tr>
          </table>
        </div>

        <h2 style="color: #198754;">🛍️ Articles Commandés</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0; background: white; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
          <thead style="background: #198754; color: white;">
            <tr>
              <th style="padding: 15px; text-align: center;">Photo</th>
              <th style="padding: 15px;">Article</th>
              <th style="padding: 15px;">Taille</th>
              <th style="padding: 15px;">Joueur</th>
              <th style="padding: 15px;">Numéro</th>
              <th style="padding: 15px;">Qté</th>
              <th style="padding: 15px;">Prix</th>
            </tr>
          </thead>
          <tbody>
            ${itemsHtml}
          </tbody>
        </table>

        <div style="background: #d4edda; padding: 20px; border-radius: 8px; text-align: center; margin: 25px 0;">
          <h2 style="color: #155724; margin: 0;">💰 TOTAL: ${total.toFixed(2)} CAD</h2>
        </div>

        <div style="background: #f8f9fa; padding: 15px; border-radius: 8px; border-left: 4px solid #198754;">
          <h3 style="color: #495057; margin-top: 0;">📋 Détails Techniques</h3>
          <p style="margin: 5px 0;"><strong>Session Stripe:</strong> ${session.id}</p>
          <p style="margin: 5px 0;"><strong>Date:</strong> ${new Date().toLocaleString('fr-FR')}</p>
          <p style="margin: 5px 0;"><strong>Status:</strong> ✅ Paiement confirmé</p>
        </div>

        <div style="text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #dee2e6;">
          <p style="color: #6c757d; margin: 0;">Email automatique - Futbolero Vintage Shop</p>
        </div>

      </div>
    </div>
  `;

  // ENVOI EMAIL
  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: 'futbolerovintageshop@gmail.com',
    subject: `🔔 NOUVELLE COMMANDE - ${customerData.nom || 'Client'} ${customerData.prenom || ''} - ${total.toFixed(2)} CAD`,
    html: emailHtml,
    text: `Nouvelle commande reçue de ${session.customer_email}. Total: ${total.toFixed(2)} CAD. Session: ${session.id}`
  };

  console.log('📤 Envoi email...');
  console.log('📧 FROM:', process.env.EMAIL_USER);
  console.log('📧 TO: futbolerovintageshop@gmail.com');
  
  try {
    const info = await transporter.sendMail(mailOptions);
    console.log('✅ EMAIL ENVOYÉ AVEC SUCCÈS!');
    console.log('📬 Message ID:', info.messageId);
    console.log('📬 Response:', info.response);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error('❌ ERREUR EMAIL:', error);
    return { success: false, error: error.message };
  }
}

// Test direct d'email
app.post('/test-email-direct', async (req, res) => {
  console.log('🧪 Test email direct');
  
  const testMailOptions = {
    from: process.env.EMAIL_USER,
    to: 'futbolerovintageshop@gmail.com',
    subject: '🧪 Test Email Direct - ' + new Date().toLocaleString(),
    html: '<h1>✅ Test email fonctionnel!</h1><p>Ce mail confirme que le système email fonctionne.</p>',
    text: 'Test email fonctionnel!'
  };

  try {
    const info = await transporter.sendMail(testMailOptions);
    console.log('✅ Test email envoyé:', info.messageId);
    res.json({ success: true, messageId: info.messageId });
  } catch (error) {
    console.error('❌ Erreur test email:', error);
    res.status(500).json({ error: error.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Serveur démarré sur le port ${PORT}`);
  console.log('📧 EMAIL_USER:', process.env.EMAIL_USER);
  console.log('🔑 GMAIL_APP_PASSWORD:', !!process.env.GMAIL_APP_PASSWORD ? 'Configuré' : 'MANQUANT');
  console.log('💳 STRIPE_SECRET_KEY:', !!process.env.STRIPE_SECRET_KEY ? 'Configuré' : 'MANQUANT');
  console.log('🪝 STRIPE_WEBHOOK_SECRET:', !!process.env.STRIPE_WEBHOOK_SECRET ? 'Configuré' : 'MANQUANT');
});
