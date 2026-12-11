'use strict';

/* ==================================================================== */
/* Business verticals                                                   */
/*                                                                      */
/* TIL is not a chicken-shop till. A vertical describes how a business   */
/* actually trades: what it sells, whether it charges VAT, whether it    */
/* adds a service charge, whether it needs tables, and whether stock is  */
/* tracked. Creating a premises picks a vertical and TIL lays down the   */
/* catalogue and the settings that vertical expects.                     */
/*                                                                      */
/* Item tuples: [category, name, price, cost, openingStock, sku]         */
/* Nothing here is ever seeded automatically.                            */
/* ==================================================================== */

const VERTICALS = {
  fastfood: {
    label: 'Fast Food / QSR',
    icon: '🍗',
    blurb: 'Counter service, quick tickets, combos and buckets.',
    unit_label: 'Item',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['dine_in', 'takeaway', 'delivery'],
    categories: ['Chicken', 'Burgers', 'Pizza', 'Sides', 'Drinks', 'Desserts'],
    items: [
      ['Chicken', '2 Piece Chicken & Chips', 5.00, 2.10, 120, 'FF-001'],
      ['Chicken', '3 Piece Chicken & Chips', 6.50, 2.80, 90, 'FF-002'],
      ['Chicken', '1/4 Chicken & Chips', 4.00, 1.70, 140, 'FF-003'],
      ['Chicken', 'Family Bucket (9 pc)', 18.00, 8.20, 40, 'FF-004'],
      ['Chicken', '6 Piece Wings', 5.50, 2.40, 80, 'FF-005'],
      ['Burgers', 'Chicken Burger', 3.00, 1.20, 100, 'FF-010'],
      ['Burgers', 'Chicken Wrap', 3.50, 1.40, 100, 'FF-011'],
      ['Burgers', 'Cheese Burger', 3.50, 1.50, 80, 'FF-012'],
      ['Sides', 'Chips — Regular', 1.50, 0.45, 300, 'FF-020'],
      ['Sides', 'Chips — Large', 2.00, 0.60, 250, 'FF-021'],
      ['Sides', 'Coleslaw', 1.00, 0.30, 150, 'FF-022'],
      ['Sides', 'Sadza & Gravy', 2.00, 0.70, 120, 'FF-023'],
      ['Drinks', 'Soft Drink 500ml', 1.00, 0.35, 400, 'FF-030'],
      ['Drinks', 'Bottled Water 500ml', 0.50, 0.15, 400, 'FF-031'],
      ['Desserts', 'Ice Cream Cone', 1.00, 0.30, 200, 'FF-040']
    ]
  },

  restaurant: {
    label: 'Restaurant / Full Service',
    icon: '🍽️',
    blurb: 'Table service, courses, service charge on the bill.',
    unit_label: 'Dish',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 10,
    table_count: 24,
    order_types: ['dine_in', 'takeaway', 'delivery'],
    categories: ['Starters', 'Mains', 'Grills', 'Sides', 'Desserts', 'Drinks', 'Wine'],
    items: [
      ['Starters', 'Chicken Livers Peri-Peri', 6.00, 2.20, 40, 'RS-001'],
      ['Starters', 'Calamari Rings', 8.50, 3.60, 30, 'RS-002'],
      ['Starters', 'Soup of the Day', 4.50, 1.20, 50, 'RS-003'],
      ['Mains', 'Grilled Chicken Breast', 14.00, 5.40, 40, 'RS-010'],
      ['Mains', 'Beef Fillet 250g', 24.00, 10.50, 25, 'RS-011'],
      ['Mains', 'Grilled Tilapia', 18.00, 7.80, 20, 'RS-012'],
      ['Mains', 'Vegetable Curry', 11.00, 3.20, 30, 'RS-013'],
      ['Grills', 'T-Bone 500g', 28.00, 13.00, 18, 'RS-020'],
      ['Grills', 'Boerewors Platter', 16.00, 6.40, 22, 'RS-021'],
      ['Sides', 'Hand-Cut Chips', 3.50, 0.90, 120, 'RS-030'],
      ['Sides', 'Garden Salad', 4.00, 1.10, 60, 'RS-031'],
      ['Sides', 'Sadza & Greens', 3.00, 0.80, 80, 'RS-032'],
      ['Desserts', 'Malva Pudding', 5.50, 1.60, 40, 'RS-040'],
      ['Drinks', 'Still Water 750ml', 2.50, 0.70, 100, 'RS-050'],
      ['Drinks', 'Craft Lemonade', 3.50, 0.90, 80, 'RS-051'],
      ['Wine', 'House Red (glass)', 6.00, 2.00, 60, 'RS-060']
    ]
  },

  cafe: {
    label: 'Café / Coffee Shop',
    icon: '☕',
    blurb: 'Espresso bar, pastries, all-day breakfast.',
    unit_label: 'Item',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 12,
    order_types: ['dine_in', 'takeaway', 'delivery'],
    categories: ['Coffee', 'Tea', 'Cold Drinks', 'Breakfast', 'Pastries', 'Sandwiches'],
    items: [
      ['Coffee', 'Espresso', 2.00, 0.45, 500, 'CF-001'],
      ['Coffee', 'Americano', 2.50, 0.50, 500, 'CF-002'],
      ['Coffee', 'Flat White', 3.20, 0.85, 400, 'CF-003'],
      ['Coffee', 'Cappuccino', 3.20, 0.90, 400, 'CF-004'],
      ['Coffee', 'Caramel Latte', 3.80, 1.05, 350, 'CF-005'],
      ['Tea', 'Rooibos Pot', 2.80, 0.40, 200, 'CF-010'],
      ['Tea', 'Chai Latte', 3.40, 0.95, 200, 'CF-011'],
      ['Cold Drinks', 'Iced Coffee', 3.60, 1.00, 200, 'CF-020'],
      ['Cold Drinks', 'Fresh Orange Juice', 3.00, 0.90, 150, 'CF-021'],
      ['Breakfast', 'Eggs Benedict', 8.50, 2.90, 40, 'CF-030'],
      ['Breakfast', 'Avocado Toast', 7.00, 2.30, 50, 'CF-031'],
      ['Breakfast', 'Full Breakfast', 11.00, 4.10, 35, 'CF-032'],
      ['Pastries', 'Butter Croissant', 2.20, 0.60, 80, 'CF-040'],
      ['Pastries', 'Cinnamon Roll', 2.80, 0.75, 60, 'CF-041'],
      ['Sandwiches', 'Chicken Mayo Sandwich', 5.50, 1.80, 50, 'CF-050']
    ]
  },

  bakery: {
    label: 'Bakery / Patisserie',
    icon: '🥖',
    blurb: 'Breads, confectionery, cakes to order.',
    unit_label: 'Item',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['takeaway', 'delivery'],
    categories: ['Bread', 'Confectionery', 'Cakes', 'Savouries', 'Drinks'],
    items: [
      ['Bread', 'White Loaf', 1.20, 0.45, 200, 'BK-001'],
      ['Bread', 'Brown Loaf', 1.50, 0.55, 180, 'BK-002'],
      ['Bread', 'Farmhouse Loaf', 2.20, 0.80, 120, 'BK-003'],
      ['Bread', 'Rolls (6 pack)', 1.80, 0.60, 150, 'BK-004'],
      ['Confectionery', 'Doughnut', 0.80, 0.22, 300, 'BK-010'],
      ['Confectionery', 'Scone', 0.60, 0.18, 250, 'BK-011'],
      ['Confectionery', 'Cinnamon Bun', 1.20, 0.35, 150, 'BK-012'],
      ['Confectionery', 'Custard Tart', 1.50, 0.45, 120, 'BK-013'],
      ['Cakes', 'Victoria Sponge Slice', 2.50, 0.75, 60, 'BK-020'],
      ['Cakes', 'Chocolate Cake Slice', 2.80, 0.85, 60, 'BK-021'],
      ['Cakes', 'Celebration Cake (per kg)', 22.00, 8.00, 10, 'BK-022'],
      ['Savouries', 'Meat Pie', 1.00, 0.30, 200, 'BK-030'],
      ['Savouries', 'Sausage Roll', 1.20, 0.38, 180, 'BK-031'],
      ['Savouries', 'Chicken Puff', 1.40, 0.45, 150, 'BK-032'],
      ['Drinks', 'Bottled Water 500ml', 0.50, 0.15, 300, 'BK-040']
    ]
  },

  grocery: {
    label: 'Grocery / Supermarket',
    icon: '🛒',
    blurb: 'High-volume SKUs, barcode scanning, tight stock.',
    unit_label: 'SKU',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['retail', 'delivery'],
    categories: ['Staples', 'Dairy', 'Bakery', 'Beverages', 'Household', 'Fresh Produce', 'Snacks'],
    items: [
      ['Staples', 'Maize Meal 10kg', 9.50, 7.20, 80, 'GR-001'],
      ['Staples', 'Rice 2kg', 3.80, 2.80, 120, 'GR-002'],
      ['Staples', 'Cooking Oil 2L', 4.20, 3.10, 90, 'GR-003'],
      ['Staples', 'Sugar 2kg', 2.90, 2.10, 150, 'GR-004'],
      ['Dairy', 'Full Cream Milk 1L', 1.60, 1.15, 200, 'GR-010'],
      ['Dairy', 'Yoghurt 500ml', 1.90, 1.30, 120, 'GR-011'],
      ['Dairy', 'Cheddar 400g', 4.50, 3.30, 60, 'GR-012'],
      ['Bakery', 'White Bread Loaf', 1.20, 0.85, 180, 'GR-020'],
      ['Beverages', 'Tea Bags 100s', 3.20, 2.30, 90, 'GR-030'],
      ['Beverages', 'Instant Coffee 200g', 5.60, 4.20, 70, 'GR-031'],
      ['Beverages', 'Soft Drink 2L', 1.80, 1.25, 160, 'GR-032'],
      ['Household', 'Washing Powder 2kg', 5.40, 4.10, 80, 'GR-040'],
      ['Household', 'Dish Soap 750ml', 2.10, 1.45, 100, 'GR-041'],
      ['Fresh Produce', 'Tomatoes (per kg)', 1.80, 1.10, 60, 'GR-050'],
      ['Fresh Produce', 'Onions (per kg)', 1.40, 0.85, 70, 'GR-051'],
      ['Snacks', 'Potato Chips 150g', 1.50, 1.00, 200, 'GR-060']
    ]
  },

  butchery: {
    label: 'Butchery / Meat',
    icon: '🥩',
    blurb: 'Weighed cuts, price per kg, daily stock.',
    unit_label: 'Cut',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['retail', 'delivery'],
    categories: ['Beef', 'Chicken', 'Pork', 'Goat', 'Processed', 'Offal'],
    items: [
      ['Beef', 'Beef Stew (per kg)', 8.50, 6.20, 60, 'BT-001'],
      ['Beef', 'Beef Mince (per kg)', 7.80, 5.60, 50, 'BT-002'],
      ['Beef', 'T-Bone (per kg)', 11.50, 8.40, 30, 'BT-003'],
      ['Beef', 'Brisket (per kg)', 9.20, 6.70, 35, 'BT-004'],
      ['Chicken', 'Whole Chicken (per kg)', 4.80, 3.40, 80, 'BT-010'],
      ['Chicken', 'Chicken Breasts (per kg)', 6.20, 4.50, 60, 'BT-011'],
      ['Chicken', 'Chicken Drumsticks (per kg)', 5.10, 3.70, 70, 'BT-012'],
      ['Pork', 'Pork Chops (per kg)', 7.40, 5.30, 40, 'BT-020'],
      ['Pork', 'Pork Belly (per kg)', 6.80, 4.90, 30, 'BT-021'],
      ['Goat', 'Goat Meat (per kg)', 9.80, 7.10, 25, 'BT-030'],
      ['Processed', 'Boerewors (per kg)', 7.90, 5.70, 45, 'BT-040'],
      ['Processed', 'Beef Sausages (per kg)', 6.50, 4.60, 50, 'BT-041'],
      ['Offal', 'Beef Liver (per kg)', 5.40, 3.80, 30, 'BT-050'],
      ['Offal', 'Chicken Feet (per kg)', 3.20, 2.10, 40, 'BT-051']
    ]
  },

  pharmacy: {
    label: 'Pharmacy / Health',
    icon: '💊',
    blurb: 'Batch-tracked medicine, prescription flag, expiry.',
    unit_label: 'Line',
    tax_rate: 0,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['retail'],
    categories: ['Pain Relief', 'Cold & Flu', 'Chronic', 'Vitamins', 'First Aid', 'Baby Care', 'Personal Care'],
    items: [
      ['Pain Relief', 'Paracetamol 500mg (20)', 1.50, 0.70, 300, 'PH-001'],
      ['Pain Relief', 'Ibuprofen 400mg (20)', 2.20, 1.10, 250, 'PH-002'],
      ['Pain Relief', 'Aspirin 300mg (20)', 1.80, 0.85, 200, 'PH-003'],
      ['Cold & Flu', 'Flu Relief Sachets (10)', 3.50, 1.90, 150, 'PH-010'],
      ['Cold & Flu', 'Cough Syrup 200ml', 4.20, 2.30, 100, 'PH-011'],
      ['Cold & Flu', 'Throat Lozenges', 1.90, 0.90, 180, 'PH-012'],
      ['Chronic', 'Metformin 500mg (30)', 3.80, 2.00, 120, 'PH-020'],
      ['Chronic', 'Amlodipine 5mg (30)', 4.10, 2.20, 100, 'PH-021'],
      ['Vitamins', 'Vitamin C 1000mg (30)', 3.20, 1.60, 140, 'PH-030'],
      ['Vitamins', 'Multivitamin (30)', 4.80, 2.50, 110, 'PH-031'],
      ['First Aid', 'Plasters (20)', 1.40, 0.60, 200, 'PH-040'],
      ['First Aid', 'Antiseptic Cream 30g', 2.60, 1.20, 120, 'PH-041'],
      ['Baby Care', 'Nappies Pack (M)', 8.50, 5.90, 60, 'PH-050'],
      ['Personal Care', 'Sanitiser 250ml', 2.10, 1.00, 150, 'PH-060']
    ]
  },

  liquor: {
    label: 'Liquor / Bottle Store',
    icon: '🍷',
    blurb: 'Age-restricted sales, deposit returns, high-value SKUs.',
    unit_label: 'Bottle',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['retail', 'delivery'],
    categories: ['Beer', 'Cider', 'Wine', 'Spirits', 'Ready-to-Drink', 'Soft Drinks'],
    items: [
      ['Beer', 'Lager 6 Pack', 9.00, 6.80, 90, 'LQ-001'],
      ['Beer', 'Lager 750ml', 1.60, 1.15, 200, 'LQ-002'],
      ['Beer', 'Stout 750ml', 1.90, 1.40, 150, 'LQ-003'],
      ['Cider', 'Apple Cider 500ml', 1.80, 1.25, 180, 'LQ-010'],
      ['Cider', 'Cider 6 Pack', 10.50, 8.00, 60, 'LQ-011'],
      ['Wine', 'House Red 750ml', 7.50, 5.20, 80, 'LQ-020'],
      ['Wine', 'House White 750ml', 7.50, 5.20, 80, 'LQ-021'],
      ['Wine', 'Sparkling 750ml', 12.00, 8.60, 40, 'LQ-022'],
      ['Spirits', 'Vodka 750ml', 14.00, 10.20, 50, 'LQ-030'],
      ['Spirits', 'Whisky 750ml', 22.00, 16.50, 35, 'LQ-031'],
      ['Spirits', 'Gin 750ml', 18.00, 13.00, 40, 'LQ-032'],
      ['Ready-to-Drink', 'Gin & Tonic Can', 2.20, 1.50, 150, 'LQ-040'],
      ['Soft Drinks', 'Tonic Water 300ml', 1.20, 0.70, 200, 'LQ-050'],
      ['Soft Drinks', 'Cola 2L', 1.80, 1.25, 160, 'LQ-051']
    ]
  },

  salon: {
    label: 'Salon / Spa / Barber',
    icon: '💇',
    blurb: 'Service menu, staff commission, appointment slots.',
    unit_label: 'Service',
    track_stock: false,
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['walk_in', 'appointment'],
    categories: ['Hair', 'Braids', 'Colour', 'Nails', 'Facials', 'Massage', 'Barber'],
    items: [
      ['Hair', 'Wash & Blow Dry', 12.00, 3.00, 0, 'SL-001'],
      ['Hair', 'Relaxer & Style', 35.00, 12.00, 0, 'SL-002'],
      ['Hair', 'Trim', 8.00, 1.50, 0, 'SL-003'],
      ['Braids', 'Knotless Braids', 60.00, 22.00, 0, 'SL-010'],
      ['Braids', 'Cornrows', 25.00, 6.00, 0, 'SL-011'],
      ['Colour', 'Full Colour', 45.00, 18.00, 0, 'SL-020'],
      ['Colour', 'Highlights', 55.00, 22.00, 0, 'SL-021'],
      ['Nails', 'Gel Manicure', 20.00, 5.00, 0, 'SL-030'],
      ['Nails', 'Pedicure', 25.00, 6.50, 0, 'SL-031'],
      ['Facials', 'Deep Cleanse Facial', 30.00, 9.00, 0, 'SL-040'],
      ['Massage', 'Full Body Massage 60min', 40.00, 8.00, 0, 'SL-050'],
      ['Barber', 'Skin Fade', 10.00, 1.00, 0, 'SL-060'],
      ['Barber', 'Beard Trim', 6.00, 0.50, 0, 'SL-061']
    ]
  },

  hardware: {
    label: 'Hardware / Building',
    icon: '🔧',
    blurb: 'Trade counter, bulk units, quote-to-sale.',
    unit_label: 'Line',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['retail', 'delivery'],
    categories: ['Cement', 'Timber', 'Plumbing', 'Electrical', 'Paint', 'Tools', 'Fasteners'],
    items: [
      ['Cement', 'Cement 50kg', 9.50, 7.80, 400, 'HW-001'],
      ['Timber', 'Pine 2.4m (per length)', 6.80, 4.90, 200, 'HW-010'],
      ['Timber', 'Plywood 18mm Sheet', 28.00, 21.00, 40, 'HW-011'],
      ['Plumbing', 'PVC Pipe 3m 50mm', 5.40, 3.80, 120, 'HW-020'],
      ['Plumbing', 'Tap Set', 12.00, 8.20, 60, 'HW-021'],
      ['Electrical', '2.5mm Cable (per m)', 1.20, 0.80, 500, 'HW-030'],
      ['Electrical', 'Single Socket', 3.40, 2.10, 150, 'HW-031'],
      ['Electrical', 'LED Bulb 9W', 2.20, 1.30, 300, 'HW-032'],
      ['Paint', 'Wall Paint 20L', 42.00, 32.00, 30, 'HW-040'],
      ['Paint', 'Undercoat 5L', 15.00, 11.00, 40, 'HW-041'],
      ['Tools', 'Claw Hammer', 8.50, 5.60, 50, 'HW-050'],
      ['Tools', 'Tape Measure 5m', 4.20, 2.60, 80, 'HW-051'],
      ['Fasteners', 'Nails 1kg (per kg)', 2.80, 1.90, 200, 'HW-060'],
      ['Fasteners', 'Screws Box (100)', 3.60, 2.30, 150, 'HW-061']
    ]
  },

  fuel: {
    label: 'Fuel / Filling Station',
    icon: '⛽',
    blurb: 'Litres, pump numbers, forecourt shop.',
    unit_label: 'Litre',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['forecourt', 'retail'],
    categories: ['Fuel', 'Lubricants', 'Forecourt Shop', 'Car Care'],
    items: [
      ['Fuel', 'Petrol 95 (per litre)', 1.55, 1.38, 20000, 'FL-001'],
      ['Fuel', 'Petrol 93 (per litre)', 1.52, 1.35, 15000, 'FL-002'],
      ['Fuel', 'Diesel 50ppm (per litre)', 1.62, 1.44, 18000, 'FL-003'],
      ['Lubricants', 'Engine Oil 5L', 28.00, 21.00, 40, 'FL-010'],
      ['Lubricants', 'Gearbox Oil 1L', 9.50, 6.80, 50, 'FL-011'],
      ['Forecourt Shop', 'Soft Drink 500ml', 1.00, 0.60, 300, 'FL-020'],
      ['Forecourt Shop', 'Snack Bar', 1.20, 0.70, 250, 'FL-021'],
      ['Forecourt Shop', 'Bottled Water 500ml', 0.60, 0.30, 300, 'FL-022'],
      ['Car Care', 'Screen Wash 1L', 4.20, 2.60, 60, 'FL-030'],
      ['Car Care', 'Tyre Shine', 6.50, 4.00, 40, 'FL-031']
    ]
  },

  fashion: {
    label: 'Fashion / Apparel',
    icon: '👕',
    blurb: 'Size and colour variants, seasonal markdowns.',
    unit_label: 'Piece',
    track_stock: false,
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['retail', 'delivery'],
    categories: ['Tops', 'Bottoms', 'Dresses', 'Footwear', 'Accessories', 'Kids'],
    items: [
      ['Tops', 'Cotton T-Shirt', 12.00, 5.50, 80, 'FS-001'],
      ['Tops', 'Formal Shirt', 24.00, 11.00, 50, 'FS-002'],
      ['Tops', 'Hoodie', 32.00, 15.00, 40, 'FS-003'],
      ['Bottoms', 'Slim Jeans', 30.00, 14.00, 60, 'FS-010'],
      ['Bottoms', 'Chino Trousers', 28.00, 13.00, 45, 'FS-011'],
      ['Dresses', 'Summer Dress', 38.00, 17.00, 30, 'FS-020'],
      ['Dresses', 'Evening Dress', 65.00, 30.00, 15, 'FS-021'],
      ['Footwear', 'Canvas Sneakers', 35.00, 16.00, 40, 'FS-030'],
      ['Footwear', 'Leather Sandals', 28.00, 12.50, 35, 'FS-031'],
      ['Accessories', 'Leather Belt', 15.00, 6.00, 60, 'FS-040'],
      ['Accessories', 'Sunglasses', 18.00, 7.50, 50, 'FS-041'],
      ['Kids', 'Kids T-Shirt', 8.00, 3.50, 70, 'FS-050'],
      ['Kids', 'Kids Sneakers', 22.00, 10.00, 30, 'FS-051']
    ]
  },

  electronics: {
    label: 'Electronics / Tech',
    icon: '📱',
    blurb: 'Serial-tracked, warranties, high-ticket items.',
    unit_label: 'Unit',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['retail', 'delivery'],
    categories: ['Phones', 'Audio', 'Computing', 'Accessories', 'Power', 'TV'],
    items: [
      ['Phones', 'Smartphone 128GB', 220.00, 175.00, 20, 'EL-001'],
      ['Phones', 'Feature Phone', 35.00, 26.00, 40, 'EL-002'],
      ['Audio', 'Bluetooth Earbuds', 28.00, 17.00, 60, 'EL-010'],
      ['Audio', 'Bluetooth Speaker', 45.00, 30.00, 35, 'EL-011'],
      ['Computing', 'Laptop 15" 8GB', 520.00, 430.00, 8, 'EL-020'],
      ['Computing', 'Wireless Mouse', 12.00, 6.50, 80, 'EL-021'],
      ['Computing', 'USB-C Hub', 22.00, 13.00, 50, 'EL-022'],
      ['Accessories', 'Phone Case', 6.00, 2.20, 150, 'EL-030'],
      ['Accessories', 'Screen Protector', 4.00, 1.30, 200, 'EL-031'],
      ['Power', 'Power Bank 20000mAh', 32.00, 20.00, 45, 'EL-040'],
      ['Power', 'Fast Charger 65W', 18.00, 10.50, 60, 'EL-041'],
      ['TV', 'Smart TV 43"', 340.00, 280.00, 10, 'EL-050']
    ]
  },

  laundry: {
    label: 'Laundry / Dry Cleaning',
    icon: '🧺',
    blurb: 'Per-piece pricing, collection and delivery runs.',
    unit_label: 'Piece',
    tax_rate: 15,
    tax_inclusive: true,
    service_charge_rate: 0,
    table_count: 0,
    order_types: ['drop_off', 'collection'],
    categories: ['Wash & Fold', 'Dry Clean', 'Ironing', 'Bedding', 'Specialist'],
    items: [
      ['Wash & Fold', 'Wash & Fold (per kg)', 1.80, 0.70, 0, 'LD-001'],
      ['Wash & Fold', 'Shirt Wash & Iron', 1.20, 0.40, 0, 'LD-002'],
      ['Dry Clean', 'Suit (2 piece)', 8.50, 3.20, 0, 'LD-010'],
      ['Dry Clean', 'Dress', 6.50, 2.40, 0, 'LD-011'],
      ['Dry Clean', 'Coat / Jacket', 7.00, 2.60, 0, 'LD-012'],
      ['Ironing', 'Ironing (per piece)', 0.80, 0.25, 0, 'LD-020'],
      ['Bedding', 'Duvet (double)', 9.00, 3.40, 0, 'LD-030'],
      ['Bedding', 'Bed Sheet Set', 5.50, 2.00, 0, 'LD-031'],
      ['Specialist', 'Curtains (per panel)', 7.50, 2.80, 0, 'LD-040'],
      ['Specialist', 'Wedding Dress', 45.00, 18.00, 0, 'LD-041']
    ]
  },

  hotel: {
    label: 'Hotel / Lodge / Guesthouse',
    icon: '\ud83c\udfe8',
    blurb: 'Room nights, restaurant tabs and conference bookings.',
    unit_label: 'Room night',
    track_stock: false,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 10, table_count: 12,
    order_types: ['walk_in', 'booking', 'dine_in', 'takeaway'],
    categories: ['Rooms', 'Conference', 'Restaurant', 'Bar', 'Laundry', 'Extras'],
    items: [
      ['Rooms', 'Standard Room (per night)', 55.00, 18.00, 0, 'HT-001'],
      ['Rooms', 'Executive Room (per night)', 85.00, 26.00, 0, 'HT-002'],
      ['Rooms', 'Family Suite (per night)', 120.00, 38.00, 0, 'HT-003'],
      ['Rooms', 'Day Use (6 hours)', 30.00, 9.00, 0, 'HT-004'],
      ['Conference', 'Conference Hall (half day)', 150.00, 40.00, 0, 'HT-010'],
      ['Conference', 'Boardroom (per hour)', 25.00, 6.00, 0, 'HT-011'],
      ['Restaurant', 'Full Breakfast', 8.00, 2.60, 0, 'HT-020'],
      ['Bar', 'House Wine (bottle)', 18.00, 8.00, 40, 'HT-030'],
      ['Laundry', 'Same-day Laundry (per kg)', 4.00, 1.20, 0, 'HT-040'],
      ['Extras', 'Airport Transfer', 20.00, 8.00, 0, 'HT-050']
    ]
  },

  carwash: {
    label: 'Car Wash / Detailing',
    icon: '\ud83d\ude97',
    blurb: 'Wash bays, valet packages and per-vehicle pricing.',
    unit_label: 'Vehicle',
    track_stock: false,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['walk_in', 'booking', 'collection'],
    categories: ['Exterior', 'Interior', 'Packages', 'Detailing', 'Extras'],
    items: [
      ['Exterior', 'Basic Wash — Sedan', 5.00, 1.20, 0, 'CW-001'],
      ['Exterior', 'Basic Wash — SUV / Bakkie', 7.00, 1.80, 0, 'CW-002'],
      ['Exterior', 'Underbody Rinse', 3.00, 0.60, 0, 'CW-003'],
      ['Interior', 'Interior Vacuum', 4.00, 0.90, 0, 'CW-010'],
      ['Interior', 'Seat Shampoo (per seat)', 6.00, 1.80, 0, 'CW-011'],
      ['Packages', 'Full Valet — Sedan', 25.00, 6.50, 0, 'CW-020'],
      ['Packages', 'Full Valet — SUV', 32.00, 8.00, 0, 'CW-021'],
      ['Detailing', 'Machine Polish', 45.00, 12.00, 0, 'CW-030'],
      ['Detailing', 'Ceramic Coating', 120.00, 40.00, 0, 'CW-031'],
      ['Extras', 'Engine Bay Clean', 10.00, 2.50, 0, 'CW-040']
    ]
  },

  gym: {
    label: 'Gym / Fitness Studio',
    icon: '\ud83c\udfcb\ufe0f',
    blurb: 'Memberships, day passes, classes and personal training.',
    unit_label: 'Membership',
    track_stock: false,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['walk_in', 'subscription', 'booking'],
    categories: ['Day Pass', 'Membership', 'Classes', 'Personal Training', 'Retail'],
    items: [
      ['Day Pass', 'Single Day Pass', 5.00, 1.00, 0, 'GY-001'],
      ['Day Pass', 'Week Pass', 20.00, 4.00, 0, 'GY-002'],
      ['Membership', 'Monthly Membership', 45.00, 10.00, 0, 'GY-010'],
      ['Membership', 'Quarterly Membership', 120.00, 26.00, 0, 'GY-011'],
      ['Membership', 'Annual Membership', 400.00, 90.00, 0, 'GY-012'],
      ['Classes', 'Spin Class (per session)', 6.00, 1.50, 0, 'GY-020'],
      ['Classes', 'Yoga Class (per session)', 7.00, 1.80, 0, 'GY-021'],
      ['Personal Training', 'PT Session (1 hour)', 25.00, 8.00, 0, 'GY-030'],
      ['Personal Training', 'PT Pack (10 sessions)', 220.00, 70.00, 0, 'GY-031'],
      ['Retail', 'Protein Shake', 4.00, 1.40, 60, 'GY-040']
    ]
  },

  school: {
    label: 'School / College / Training',
    icon: '\ud83c\udf93',
    blurb: 'Tuition, levies, uniforms, books and exam fees.',
    unit_label: 'Enrolment',
    track_stock: false,
    tax_rate: 0, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['walk_in', 'subscription', 'admission'],
    categories: ['Tuition', 'Levies', 'Uniform', 'Books', 'Transport', 'Exams'],
    items: [
      ['Tuition', 'Term Fees — Junior', 180.00, 0, 0, 'SC-001'],
      ['Tuition', 'Term Fees — Senior', 240.00, 0, 0, 'SC-002'],
      ['Tuition', 'Registration Fee', 50.00, 0, 0, 'SC-003'],
      ['Levies', 'Development Levy', 40.00, 0, 0, 'SC-010'],
      ['Levies', 'Sports Levy', 15.00, 0, 0, 'SC-011'],
      ['Uniform', 'Full Uniform Set', 65.00, 32.00, 40, 'SC-020'],
      ['Uniform', 'Sports Kit', 28.00, 13.00, 50, 'SC-021'],
      ['Books', 'Textbook Bundle', 45.00, 26.00, 60, 'SC-030'],
      ['Transport', 'Monthly School Run', 60.00, 22.00, 0, 'SC-040'],
      ['Exams', 'Exam Entry Fee', 35.00, 0, 0, 'SC-050']
    ]
  },

  clinic: {
    label: 'Clinic / Medical Practice',
    icon: '\ud83c\udfe5',
    blurb: 'Consultations, procedures, medicines and medical aid billing.',
    unit_label: 'Consultation',
    track_stock: false,
    tax_rate: 0, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['walk_in', 'appointment', 'admission'],
    categories: ['Consultation', 'Procedures', 'Laboratory', 'Medicines', 'Dressings'],
    items: [
      ['Consultation', 'General Consultation', 25.00, 6.00, 0, 'CL-001'],
      ['Consultation', 'Follow-up Visit', 15.00, 3.50, 0, 'CL-002'],
      ['Consultation', 'Specialist Consultation', 55.00, 15.00, 0, 'CL-003'],
      ['Procedures', 'Wound Suturing', 40.00, 12.00, 0, 'CL-010'],
      ['Procedures', 'Nebulisation', 18.00, 5.00, 0, 'CL-011'],
      ['Laboratory', 'Malaria Rapid Test', 8.00, 2.50, 0, 'CL-020'],
      ['Laboratory', 'Full Blood Count', 22.00, 8.00, 0, 'CL-021'],
      ['Medicines', 'Paracetamol 500mg (10)', 2.50, 0.80, 200, 'CL-030'],
      ['Medicines', 'Amoxicillin 500mg (21)', 9.00, 3.40, 120, 'CL-031'],
      ['Dressings', 'Wound Dressing', 12.00, 3.20, 0, 'CL-040']
    ]
  },

  courier: {
    label: 'Courier / Logistics',
    icon: '\ud83d\udce6',
    blurb: 'Parcels by weight and zone, plus same-day runs.',
    unit_label: 'Parcel',
    track_stock: false,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['drop_off', 'collection', 'delivery'],
    categories: ['Local', 'Intercity', 'Same Day', 'Freight', 'Extras'],
    items: [
      ['Local', 'Local Envelope', 4.00, 1.20, 0, 'CR-001'],
      ['Local', 'Local Parcel (up to 5kg)', 7.00, 2.40, 0, 'CR-002'],
      ['Intercity', 'Intercity Parcel (up to 10kg)', 15.00, 6.00, 0, 'CR-010'],
      ['Intercity', 'Intercity Parcel (up to 25kg)', 28.00, 12.00, 0, 'CR-011'],
      ['Same Day', 'Same Day Run (within city)', 12.00, 4.50, 0, 'CR-020'],
      ['Same Day', 'Urgent Express (2 hours)', 20.00, 7.00, 0, 'CR-021'],
      ['Freight', 'Pallet Freight (per pallet)', 85.00, 45.00, 0, 'CR-030'],
      ['Extras', 'Proof of Delivery', 2.00, 0.30, 0, 'CR-040'],
      ['Extras', 'Packaging & Wrap', 3.00, 1.10, 0, 'CR-041'],
      ['Extras', 'Insurance (per $100)', 2.50, 0.80, 0, 'CR-042']
    ]
  },

  printing: {
    label: 'Printing / Stationery',
    icon: '\ud83d\udda8\ufe0f',
    blurb: 'Per-page printing, binding, signage and office supplies.',
    unit_label: 'Job',
    track_stock: false,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['walk_in', 'collection', 'delivery'],
    categories: ['Printing', 'Copying', 'Binding', 'Signage', 'Stationery'],
    items: [
      ['Printing', 'A4 Black & White (per page)', 0.10, 0.03, 0, 'PR-001'],
      ['Printing', 'A4 Colour (per page)', 0.45, 0.16, 0, 'PR-002'],
      ['Printing', 'A3 Colour (per page)', 0.90, 0.34, 0, 'PR-003'],
      ['Copying', 'Photocopy A4 (per page)', 0.08, 0.02, 0, 'PR-010'],
      ['Binding', 'Comb Binding', 3.50, 1.10, 0, 'PR-020'],
      ['Binding', 'Thermal Binding', 6.00, 2.20, 0, 'PR-021'],
      ['Binding', 'Lamination A4', 1.50, 0.45, 0, 'PR-022'],
      ['Signage', 'PVC Banner (per sqm)', 12.00, 4.50, 0, 'PR-030'],
      ['Stationery', 'A4 Ream (500 sheets)', 5.00, 3.20, 80, 'PR-040'],
      ['Stationery', 'Ballpoint Pen (each)', 0.50, 0.18, 300, 'PR-041']
    ]
  },

  airtime: {
    label: 'Mobile Money / Airtime',
    icon: '\ud83d\udcf1',
    blurb: 'Airtime, data bundles, bill payments and cash-in/out.',
    unit_label: 'Transaction',
    track_stock: false,
    tax_rate: 0, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['walk_in', 'retail'],
    categories: ['Airtime', 'Data', 'Bills', 'Wallet', 'Commission'],
    items: [
      ['Airtime', 'Airtime $1', 1.00, 0.95, 0, 'MM-001'],
      ['Airtime', 'Airtime $5', 5.00, 4.75, 0, 'MM-002'],
      ['Airtime', 'Airtime $10', 10.00, 9.50, 0, 'MM-003'],
      ['Data', 'Daily Data Bundle', 1.00, 0.85, 0, 'MM-010'],
      ['Data', 'Weekly Data Bundle', 5.00, 4.30, 0, 'MM-011'],
      ['Data', 'Monthly Data Bundle', 15.00, 13.20, 0, 'MM-012'],
      ['Bills', 'ZESA Token Purchase', 10.00, 9.90, 0, 'MM-020'],
      ['Bills', 'Water Bill Payment', 20.00, 19.80, 0, 'MM-021'],
      ['Wallet', 'Cash-In Fee', 1.00, 0.10, 0, 'MM-030'],
      ['Wallet', 'Cash-Out Fee', 1.50, 0.15, 0, 'MM-031']
    ]
  },

  vet: {
    label: 'Veterinary / Pet Care',
    icon: '\ud83d\udc3e',
    blurb: 'Consults, vaccinations, grooming and pet supplies.',
    unit_label: 'Visit',
    track_stock: false,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['walk_in', 'appointment', 'admission'],
    categories: ['Consultation', 'Vaccination', 'Surgery', 'Grooming', 'Supplies'],
    items: [
      ['Consultation', 'General Consult', 20.00, 5.00, 0, 'VT-001'],
      ['Consultation', 'Emergency Consult', 45.00, 12.00, 0, 'VT-002'],
      ['Vaccination', 'Rabies Vaccine', 12.00, 4.50, 0, 'VT-010'],
      ['Vaccination', 'Annual Booster', 18.00, 6.50, 0, 'VT-011'],
      ['Surgery', 'Spay (Cat)', 65.00, 22.00, 0, 'VT-020'],
      ['Surgery', 'Neuter (Dog)', 80.00, 28.00, 0, 'VT-021'],
      ['Grooming', 'Full Groom — Small Breed', 22.00, 6.00, 0, 'VT-030'],
      ['Grooming', 'Nail Trim', 5.00, 1.00, 0, 'VT-031'],
      ['Supplies', 'Dog Food 2kg', 9.00, 5.50, 60, 'VT-040'],
      ['Supplies', 'Flea Treatment', 7.50, 4.00, 45, 'VT-041']
    ]
  },

  agri: {
    label: 'Agro / Farm Supply',
    icon: '\ud83c\udf3e',
    blurb: 'Seed, fertiliser, chemicals and livestock feed by the bag.',
    unit_label: 'Bag',
    track_stock: true,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['retail', 'delivery', 'collection'],
    categories: ['Seed', 'Fertiliser', 'Chemicals', 'Feed', 'Tools'],
    items: [
      ['Seed', 'Maize Seed 10kg', 22.00, 15.00, 120, 'AG-001'],
      ['Seed', 'Soya Seed 10kg', 26.00, 18.00, 80, 'AG-002'],
      ['Seed', 'Vegetable Seed Pack', 4.00, 2.20, 200, 'AG-003'],
      ['Fertiliser', 'Compound D 50kg', 38.00, 28.00, 90, 'AG-010'],
      ['Fertiliser', 'Ammonium Nitrate 50kg', 42.00, 31.00, 70, 'AG-011'],
      ['Chemicals', 'Herbicide 1L', 12.00, 7.50, 100, 'AG-020'],
      ['Chemicals', 'Pesticide 500ml', 9.50, 5.80, 110, 'AG-021'],
      ['Feed', 'Broiler Feed 50kg', 34.00, 25.00, 85, 'AG-030'],
      ['Feed', 'Layer Mash 50kg', 31.00, 23.00, 75, 'AG-031'],
      ['Tools', 'Hoe', 8.00, 4.20, 60, 'AG-040']
    ]
  },

  garage: {
    label: 'Auto Garage / Spares',
    icon: '\ud83d\udd27',
    blurb: 'Job cards, labour hours, parts and servicing.',
    unit_label: 'Job card',
    track_stock: false,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['walk_in', 'job_card', 'collection'],
    categories: ['Labour', 'Servicing', 'Parts', 'Tyres', 'Diagnostics'],
    items: [
      ['Labour', 'Labour (per hour)', 15.00, 5.00, 0, 'GR-001'],
      ['Servicing', 'Minor Service', 60.00, 22.00, 0, 'GR-010'],
      ['Servicing', 'Major Service', 130.00, 55.00, 0, 'GR-011'],
      ['Servicing', 'Brake Pads (fitted)', 55.00, 28.00, 20, 'GR-012'],
      ['Parts', 'Oil Filter', 8.00, 4.50, 40, 'GR-020'],
      ['Parts', 'Air Filter', 12.00, 6.50, 35, 'GR-021'],
      ['Parts', 'Engine Oil 5L', 32.00, 21.00, 50, 'GR-022'],
      ['Tyres', 'Tyre Fitting (per tyre)', 6.00, 1.50, 0, 'GR-030'],
      ['Tyres', 'Wheel Alignment', 25.00, 8.00, 0, 'GR-031'],
      ['Diagnostics', 'Computer Diagnostics', 20.00, 4.00, 0, 'GR-040']
    ]
  },

  cleaning: {
    label: 'Cleaning / Domestic Services',
    icon: '\ud83e\uddf9',
    blurb: 'Per-hour crews, deep cleans and contract cleaning.',
    unit_label: 'Job',
    track_stock: false,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['booking', 'walk_in', 'subscription'],
    categories: ['Domestic', 'Commercial', 'Deep Clean', 'Specialist', 'Contracts'],
    items: [
      ['Domestic', 'House Clean (per hour)', 8.00, 3.20, 0, 'CN-001'],
      ['Domestic', 'House Clean (half day)', 28.00, 11.00, 0, 'CN-002'],
      ['Commercial', 'Office Clean (per hour)', 10.00, 4.00, 0, 'CN-010'],
      ['Commercial', 'Window Cleaning (per pane)', 2.50, 0.80, 0, 'CN-011'],
      ['Deep Clean', 'Deep Clean — 3 Bed House', 90.00, 34.00, 0, 'CN-020'],
      ['Deep Clean', 'Carpet Shampoo (per room)', 22.00, 8.00, 0, 'CN-021'],
      ['Specialist', 'Post-Construction Clean', 150.00, 60.00, 0, 'CN-030'],
      ['Specialist', 'Sofa & Upholstery', 35.00, 12.00, 0, 'CN-031'],
      ['Contracts', 'Monthly Office Contract', 220.00, 95.00, 0, 'CN-040'],
      ['Contracts', 'Monthly Domestic Contract', 120.00, 50.00, 0, 'CN-041']
    ]
  },

  events: {
    label: 'Events / Catering / Hire',
    icon: '\ud83c\udf89',
    blurb: 'Catering per head, décor, tents, chairs and sound hire.',
    unit_label: 'Event',
    track_stock: false,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 10, table_count: 0,
    order_types: ['booking', 'delivery', 'collection'],
    categories: ['Catering', 'Décor', 'Hire', 'Sound', 'Staffing'],
    items: [
      ['Catering', 'Catering (per head)', 12.00, 5.20, 0, 'EV-001'],
      ['Catering', 'Braai / BBQ Package (per head)', 15.00, 6.40, 0, 'EV-002'],
      ['Catering', 'Cocktail Snacks (per head)', 8.00, 3.10, 0, 'EV-003'],
      ['Décor', 'Table Décor (per table)', 18.00, 7.00, 0, 'EV-010'],
      ['Décor', 'Backdrop & Draping', 65.00, 24.00, 0, 'EV-011'],
      ['Hire', 'Tent 5x5m (per day)', 120.00, 40.00, 0, 'EV-020'],
      ['Hire', 'Chair (per day)', 1.50, 0.40, 0, 'EV-021'],
      ['Hire', 'Round Table (per day)', 6.00, 1.80, 0, 'EV-022'],
      ['Sound', 'PA System + DJ (per day)', 180.00, 70.00, 0, 'EV-030'],
      ['Staffing', 'Waiter (per event)', 25.00, 12.00, 0, 'EV-040']
    ]
  },

  gaming: {
    label: 'Internet Café / Gaming',
    icon: '\ud83c\udfae',
    blurb: 'Timed sessions, console hire, printing and snacks.',
    unit_label: 'Session',
    track_stock: false,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['walk_in', 'booking', 'retail'],
    categories: ['Internet', 'Gaming', 'Console', 'Printing', 'Snacks'],
    items: [
      ['Internet', 'Internet (per hour)', 1.50, 0.40, 0, 'GM-001'],
      ['Internet', 'Internet (30 min)', 0.80, 0.20, 0, 'GM-002'],
      ['Gaming', 'PC Gaming (per hour)', 2.00, 0.50, 0, 'GM-010'],
      ['Gaming', 'PS5 Session (per hour)', 3.00, 0.70, 0, 'GM-011'],
      ['Console', 'Console Hire (per day)', 25.00, 8.00, 0, 'GM-020'],
      ['Console', 'FIFA Tournament Entry', 5.00, 1.00, 0, 'GM-021'],
      ['Printing', 'Print A4 B&W (per page)', 0.15, 0.04, 0, 'GM-030'],
      ['Printing', 'Scan to Email', 0.50, 0.05, 0, 'GM-031'],
      ['Snacks', 'Soft Drink 330ml', 1.00, 0.45, 120, 'GM-040'],
      ['Snacks', 'Crisps', 1.20, 0.55, 100, 'GM-041']
    ]
  },

  water: {
    label: 'Water / Gas Delivery',
    icon: '\ud83d\udca7',
    blurb: 'Bottled water, bulk tanks and gas refills by the unit.',
    unit_label: 'Delivery',
    track_stock: true,
    tax_rate: 15, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['delivery', 'walk_in', 'refill'],
    categories: ['Bottled Water', 'Bulk Water', 'Gas', 'Accessories'],
    items: [
      ['Bottled Water', '500ml Bottle (pack of 24)', 6.00, 3.40, 150, 'WT-001'],
      ['Bottled Water', '20L Bottle (refill)', 2.00, 0.60, 200, 'WT-002'],
      ['Bottled Water', '20L Bottle (new)', 8.00, 4.20, 60, 'WT-003'],
      ['Bulk Water', '5000L Tanker Delivery', 45.00, 18.00, 0, 'WT-010'],
      ['Bulk Water', '1000L IBC Delivery', 22.00, 9.00, 0, 'WT-011'],
      ['Gas', 'Gas Refill 5kg', 12.00, 7.50, 80, 'WT-020'],
      ['Gas', 'Gas Refill 9kg', 20.00, 12.50, 60, 'WT-021'],
      ['Gas', 'Gas Refill 48kg', 95.00, 62.00, 20, 'WT-022'],
      ['Accessories', 'Dispenser Tap', 4.00, 1.60, 90, 'WT-030'],
      ['Accessories', 'Gas Regulator', 7.00, 3.20, 70, 'WT-031']
    ]
  },

  property: {
    label: 'Property / Rentals',
    icon: '\ud83c\udfe2',
    blurb: 'Rent, deposits, levies, commission and maintenance.',
    unit_label: 'Unit',
    track_stock: false,
    tax_rate: 0, tax_inclusive: true, service_charge_rate: 0, table_count: 0,
    order_types: ['subscription', 'walk_in', 'collection'],
    categories: ['Rent', 'Deposits', 'Levies', 'Commission', 'Maintenance'],
    items: [
      ['Rent', 'Monthly Rent — 1 Bed', 250.00, 0, 0, 'PT-001'],
      ['Rent', 'Monthly Rent — 2 Bed', 400.00, 0, 0, 'PT-002'],
      ['Rent', 'Monthly Rent — 3 Bed', 600.00, 0, 0, 'PT-003'],
      ['Rent', 'Commercial Space (per sqm)', 8.00, 0, 0, 'PT-004'],
      ['Deposits', 'Security Deposit', 500.00, 0, 0, 'PT-010'],
      ['Levies', 'Monthly Levy', 35.00, 0, 0, 'PT-020'],
      ['Commission', 'Letting Commission', 150.00, 0, 0, 'PT-030'],
      ['Commission', 'Sales Commission (per $1000)', 50.00, 0, 0, 'PT-031'],
      ['Maintenance', 'Plumbing Call-out', 45.00, 18.00, 0, 'PT-040'],
      ['Maintenance', 'Electrical Call-out', 50.00, 20.00, 0, 'PT-041']
    ]
  }
};

const VERTICAL_KEYS = Object.keys(VERTICALS);

/** Brands that ship with a pre-built catalogue, mapped to their vertical. */
const BRAND_VERTICAL = {
  'Chicken Inn': 'fastfood',
  'Chicken Slice': 'fastfood',
  'Pizza Inn': 'fastfood',
  'Creamy Inn': 'fastfood',
  "Baker's Inn": 'bakery'
};

function getVertical(key) {
  return VERTICALS[key] || VERTICALS.fastfood;
}

/** Public, non-sensitive description used by the premises form. */
function verticalList() {
  return VERTICAL_KEYS.map((k) => ({
    key: k,
    label: VERTICALS[k].label,
    icon: VERTICALS[k].icon,
    blurb: VERTICALS[k].blurb,
    unit_label: VERTICALS[k].unit_label,
    tax_rate: VERTICALS[k].tax_rate,
    service_charge_rate: VERTICALS[k].service_charge_rate,
    table_count: VERTICALS[k].table_count,
    order_types: VERTICALS[k].order_types,
    categories: VERTICALS[k].categories,
    item_count: VERTICALS[k].items.length
  }));
}

const ORDER_TYPES = {
  dine_in: 'Dine in',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
  retail: 'Retail',
  walk_in: 'Walk in',
  appointment: 'Appointment',
  forecourt: 'Forecourt',
  drop_off: 'Drop off',
  collection: 'Collection',
  booking: 'Booking',
  subscription: 'Subscription',
  job_card: 'Job card',
  admission: 'Admission',
  refill: 'Refill'
};

module.exports = {
  VERTICALS,
  VERTICAL_KEYS,
  BRAND_VERTICAL,
  ORDER_TYPES,
  getVertical,
  verticalList
};
