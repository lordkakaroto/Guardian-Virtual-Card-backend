const VirtualCard = require('../models/VirtualCard');
const User = require('../models/User');
const { generateCardNumber, generateCVV, generateExpiry } = require('../utils/generateCard');

// Create Virtual Card
exports.createCard = async (req, res) => {
  try {
    const { userId, limits, settings } = req.body;
    const guardianId = req.user.id;

    // Verify guardian has permission for this youth
    const guardian = await User.findById(guardianId);
    if (!guardian.linkedYouths.includes(userId)) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to create card for this user'
      });
    }

    const youth = await User.findById(userId);
    if (!youth || youth.role !== 'youth') {
      return res.status(404).json({
        success: false,
        message: 'Youth user not found'
      });
    }

    // Generate card details
    const cardDetails = {
      cardNumber: generateCardNumber(),
      expiryDate: generateExpiry(),
      cvv: generateCVV(),
      cardHolder: `${youth.profile.firstName} ${youth.profile.lastName}`
    };

    // Create virtual card
    const virtualCard = new VirtualCard({
      user: userId,
      guardian: guardianId,
      cardDetails,
      limits: limits || {},
      settings: settings || {},
      balance: 0
    });

    await virtualCard.save();

    // In production, you would integrate with Stripe or similar service here
    // const stripeCard = await stripe.issuing.cards.create({ ... });

    res.status(201).json({
      success: true,
      message: 'Virtual card created successfully',
      data: {
        card: virtualCard
      }
    });
  } catch (error) {
    console.error('Create card error:', error);
    res.status(500).json({
      success: false,
      message: 'Error creating virtual card',
      error: error.message
    });
  }
};

// Get User Cards
exports.getUserCards = async (req, res) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;

    let cards;
    if (userRole === 'guardian') {
      // Guardian can see all cards they created
      cards = await VirtualCard.find({ guardian: userId })
        .populate('user', 'profile email')
        .sort({ createdAt: -1 });
    } else {
      // Youth can only see their own cards
      cards = await VirtualCard.find({ user: userId, isActive: true })
        .populate('guardian', 'profile email')
        .sort({ createdAt: -1 });
    }

    res.json({
      success: true,
      data: { cards }
    });
  } catch (error) {
    console.error('Get cards error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching cards',
      error: error.message
    });
  }
};

// Freeze/Unfreeze Card
exports.toggleCardStatus = async (req, res) => {
  try {
    const { cardId } = req.params;
    const { status } = req.body;

    const card = await VirtualCard.findById(cardId);
    if (!card) {
      return res.status(404).json({
        success: false,
        message: 'Card not found'
      });
    }

    // Check permission
    if (req.user.role === 'guardian' && card.guardian.toString() !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this card'
      });
    }

    if (req.user.role === 'youth' && card.user.toString() !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this card'
      });
    }

    card.status = status;
    await card.save();

    res.json({
      success: true,
      message: `Card ${status === 'frozen' ? 'frozen' : 'activated'} successfully`,
      data: { card }
    });
  } catch (error) {
    console.error('Toggle card status error:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating card status',
      error: error.message
    });
  }
};

// Update Card Limits
exports.updateCardLimits = async (req, res) => {
  try {
    const { cardId } = req.params;
    const { limits } = req.body;

    const card = await VirtualCard.findById(cardId);
    if (!card) {
      return res.status(404).json({
        success: false,
        message: 'Card not found'
      });
    }

    // Only guardian can update limits
    if (card.guardian.toString() !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Only guardian can update card limits'
      });
    }

    card.limits = { ...card.limits, ...limits };
    await card.save();

    res.json({
      success: true,
      message: 'Card limits updated successfully',
      data: { card }
    });
  } catch (error) {
    console.error('Update card limits error:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating card limits',
      error: error.message
    });
  }
};