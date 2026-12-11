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
  collection: 'Collection'
};

module.exports = {
  VERTICALS,
  VERTICAL_KEYS,
  BRAND_VERTICAL,
  ORDER_TYPES,
  getVertical,
  verticalList
};
