import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { User, USER_ROLES } from '../models/User.js';
import { Service } from '../models/Service.js';

const DEFAULT_SERVICES = [
  // Men
  { itemName: 'Shirt', serviceType: 'washing', category: 'men', pricePerPiece: 80 },
  { itemName: 'Shirt', serviceType: 'ironing', category: 'men', pricePerPiece: 50 },
  { itemName: 'Shirt', serviceType: 'wash_and_iron', category: 'men', pricePerPiece: 120 },
  { itemName: 'Pant', serviceType: 'wash_and_iron', category: 'men', pricePerPiece: 150 },
  { itemName: 'Pant', serviceType: 'ironing', category: 'men', pricePerPiece: 60 },
  { itemName: 'Shalwar Kameez', serviceType: 'wash_and_iron', category: 'men', pricePerPiece: 180 },
  { itemName: 'Shalwar Kameez', serviceType: 'ironing', category: 'men', pricePerPiece: 80 },
  { itemName: '2-Piece Suit', serviceType: 'dry_clean', category: 'men', pricePerPiece: 700 },
  { itemName: 'Waistcoat', serviceType: 'dry_clean', category: 'men', pricePerPiece: 350 },

  // Women
  { itemName: 'Kameez Shalwar (2-Piece)', serviceType: 'wash_and_iron', category: 'women', pricePerPiece: 220 },
  { itemName: 'Dupatta', serviceType: 'ironing', category: 'women', pricePerPiece: 50 },
  { itemName: 'Abaya', serviceType: 'washing', category: 'women', pricePerPiece: 180 },
  { itemName: 'Formal Suit (3-Piece)', serviceType: 'dry_clean', category: 'women', pricePerPiece: 850 },

  // Kids
  { itemName: 'School Uniform', serviceType: 'wash_and_iron', category: 'kids', pricePerPiece: 100 },
  { itemName: 'Kids Shirt', serviceType: 'washing', category: 'kids', pricePerPiece: 60 },
  { itemName: 'Kids Jacket', serviceType: 'dry_clean', category: 'kids', pricePerPiece: 300 },

  // Household
  { itemName: 'Single Bedsheet', serviceType: 'washing', category: 'household', pricePerPiece: 180 },
  { itemName: 'Double Bedsheet', serviceType: 'wash_and_iron', category: 'household', pricePerPiece: 280 },
  { itemName: 'Pillow Cover', serviceType: 'ironing', category: 'household', pricePerPiece: 40 },
  { itemName: 'Curtain Panel', serviceType: 'dry_clean', category: 'household', pricePerPiece: 450 },
  { itemName: 'Blanket (Double)', serviceType: 'dry_clean', category: 'household', pricePerPiece: 900 },
];

async function seedServices() {
  try {
    await connectDatabase();
    await Service.init();

    const admin = await User.findOne({ role: USER_ROLES.ADMIN });
    if (!admin) {
      console.error('No admin user found. Run `npm run seed` first.');
      process.exitCode = 1;
      return;
    }

    let created = 0;
    let skipped = 0;

    for (const item of DEFAULT_SERVICES) {
      const exists = await Service.findOne({
        itemName: item.itemName,
        serviceType: item.serviceType,
        category: item.category,
        isDeleted: false,
      })
        .collation({ locale: 'en', strength: 2 })
        .select('_id')
        .lean();

      if (exists) {
        skipped += 1;
        continue;
      }

      await Service.create({
        ...item,
        isActive: true,
        isDeleted: false,
        createdBy: admin._id,
        updatedBy: admin._id,
      });
      created += 1;
    }

    console.log(`Services seed complete: ${created} created, ${skipped} already existed.`);
  } catch (error) {
    console.error('Failed to seed services:', error.message);
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}

seedServices();
