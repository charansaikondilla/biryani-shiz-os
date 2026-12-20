-- Seed for local/staging ONLY (fictional data). Production: replace with the owner's real menu, tables and prices.
insert into public.restaurants (id, name) values ('a0000000-0000-4000-8000-000000000001', 'Biryani Shiz') on conflict do nothing;
insert into public.branches (id, restaurant_id, name) values ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Main branch') on conflict do nothing;
insert into public.app_settings (branch_id) values ('b0000000-0000-4000-8000-000000000001') on conflict do nothing;
insert into public.menu_state (branch_id, version) values ('b0000000-0000-4000-8000-000000000001', 1) on conflict do nothing;
insert into public.reward_rules (version, restaurant_id, member_discount_bp, visits_required, min_bill_paise, reward_item_name, voucher_valid_days, effective_at)
values (1, 'a0000000-0000-4000-8000-000000000001', 500, 4, 30000, 'Chicken Dum Biryani', 30, '2026-01-01T00:00:00+05:30') on conflict do nothing;

insert into public.menu_categories (id, branch_id, name, sort) values
 ('c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Biryani', 1),
 ('c0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'Starters', 2),
 ('c0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', 'Breads & Sides', 3),
 ('c0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000001', 'Beverages', 4),
 ('c0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-000000000001', 'Desserts', 5) on conflict do nothing;

insert into public.menu_items (id, branch_id, category_id, name, description, emoji, veg, spicy, allergens, station, tax_rate_bp, price_paise, cost_paise) values
 ('d0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','Chicken Dum Biryani','Slow-cooked basmati and marinated chicken, sealed and steamed in the pot.','🍗',false,true,'{dairy}','biryani',500,24900,11200),
 ('d0000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','Mutton Dum Biryani','Tender mutton layered with saffron rice and fried onions.','🍖',false,true,'{dairy}','biryani',500,34900,17500),
 ('d0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','Veg Dum Biryani','Seasonal vegetables, paneer and whole spices.','🥕',true,false,'{dairy}','biryani',500,22900,8200),
 ('d0000000-0000-4000-8000-000000000004','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','Egg Biryani','Masala-roasted eggs over fragrant dum rice.','🥚',false,false,'{egg}','biryani',500,19900,7400),
 ('d0000000-0000-4000-8000-000000000005','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000002','Chicken 65','Crisp, curry-leaf tempered fried chicken.','🌶️',false,true,'{}','grill',500,21900,8800),
 ('d0000000-0000-4000-8000-000000000006','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000002','Paneer Tikka','Char-grilled paneer with peppers.','🧀',true,false,'{dairy}','grill',500,23900,9100),
 ('d0000000-0000-4000-8000-000000000007','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000003','Onion Raita','Cool yoghurt with onion and mint.','🥣',true,false,'{dairy}','biryani',500,4900,1200),
 ('d0000000-0000-4000-8000-000000000008','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000003','Mirchi ka Salan','Peanut-sesame chilli gravy.','🫑',true,true,'{peanut,sesame}','biryani',500,6900,1800),
 ('d0000000-0000-4000-8000-000000000009','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000004','Fresh Lime Soda','Sweet, salted or mixed.','🍋',true,false,'{}','beverages',500,7900,1500),
 ('d0000000-0000-4000-8000-000000000010','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000004','Irani Chai','Slow-brewed, milky and sweet.','☕',true,false,'{dairy}','beverages',500,3900,900),
 ('d0000000-0000-4000-8000-000000000011','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000005','Qubani ka Meetha','Stewed apricots with cream.','🍑',true,false,'{dairy,nuts}','desserts',500,12900,4200),
 ('d0000000-0000-4000-8000-000000000012','b0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000005','Double ka Meetha','Saffron bread pudding.','🍮',true,false,'{dairy,gluten,nuts}','desserts',500,10900,3300)
on conflict do nothing;
insert into public.price_versions (branch_id, item_id, old_paise, amount_paise, tax_code, by_label)
  select branch_id, id, null, price_paise, tax_rate_bp, 'seed' from public.menu_items where not exists (select 1 from public.price_versions pv where pv.item_id = menu_items.id);

insert into public.restaurant_tables (branch_id, label, zone, capacity, code)
select 'b0000000-0000-4000-8000-000000000001', 'T' || g, case when g <= 6 then 'Main Hall' when g <= 10 then 'Family' else 'Patio' end, case when g between 7 and 10 then 6 else 4 end, 'BSQ' || lpad(g::text, 2, '0') || app.random_code(6)
from generate_series(1, 12) g
where not exists (select 1 from public.restaurant_tables);
