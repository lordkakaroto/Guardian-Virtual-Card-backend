const VirtualCard = require('../models/VirtualCard');
const Transaction = require('../models/Transaction');
const { processMobileMoneyPayment } = require('../utils/mobileMoney');
const { sendNotification } = require('../utils/notifications');

// Fund Card via Mobile Money
exports.fundCard = async (req, res) => {
  try {
    const { cardId, amount, mobileMoneyNumber, provider, pin } = req.body;
    const guardianId = req.user.id;

    // Validate card ownership
    const card = await VirtualCard.findById(cardId);
    if (!card || card.guardian.toString() !== guardianId) {
      return res.status(404).json({
        success: false,
        message: 'Card not found or not authorized'
      });
    }

    // Validate amount
    if (amount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be greater than 0'
      });
    }

    // Process mobile money payment (simulated)
    const paymentResult = await processMobileMoneyPayment({
      amount,
      mobileMoneyNumber,
      provider,
      pin,
      reference: `FUND_${cardId}`
    });

    if (!paymentResult.success) {
      return res.status(400).json({
        success: false,
        message: paymentResult.message || 'Mobile money payment failed'
      });
    }

    // Update card balance
    card.balance += amount;
    await card.save();

    // Create transaction record
    const transaction = new Transaction({
      card: cardId,
      user: card.user,
      guardian: guardianId,
      amount,
      type: 'top-up',
      status: 'completed',
      description: `Card funding via ${provider}`,
      merchant: {
        name: `${provider} Mobile Money`,
        category: 'financial-services'
      },
      metadata: {
        mobileMoneyReference: paymentResult.reference,
        provider
      }
    });
    await transaction.save();

    // Send notification to youth
    const youth = await User.findById(card.user);
    if (youth && youth.notifications.email) {
      await sendNotification({
        to: youth.email,
        subject: 'Card Funded',
        message: `Your card has been funded with $${amount}. New balance: $${card.balance}`
      });
    }

    res.json({
      success: true,
      message: 'Card funded successfully',
      data: {
        newBalance: card.balance,
        transaction: transaction
      }
    });
  } catch (error) {
    console.error('Fund card error:', error);
    res.status(500).json({
      success: false,
      message: 'Error funding card',
      error: error.message
    });
  }
};

// Get Mobile Money Providers
exports.getProviders = async (req, res) => {
  try {
    // In production, this would fetch from your mobile money provider API
    const providers = [
      { id: 'mtn', name: 'MTN Mobile Money', countries: ['GH', 'UG', 'RW'] },
      { id: 'airtel', name: 'Airtel Money', countries: ['KE', 'UG', 'TZ'] },
      { id: 'vodafone', name: 'Vodafone Cash', countries: ['GH'] },
      { id: 'orange', name: 'Orange Money', countries: ['SN', 'CI', 'CM'] },
      { id: 'safaricom', name: 'M-Pesa', countries: ['KE', 'TZ'] }
    ];

    res.json({
      success: true,
      data: { providers }
    });
  } catch (error) {
    console.error('Get providers error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching providers',
      error: error.message
    });
  }
};