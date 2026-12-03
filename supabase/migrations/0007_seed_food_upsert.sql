-- ============================================================================
-- 0007 — canonical, re-runnable food seed (supersedes 0003)
--
-- Safe to execute any number of times: every row is keyed by the deterministic
-- external_id introduced in 0006 and merged with ON CONFLICT DO UPDATE, so
-- editing a value here and re-running updates the row instead of duplicating it.
-- ============================================================================

with seed (name, name_zh, category, cuisine, region, kcal, protein, carbs, fat, fiber) as (
  values
    ('Steamed white rice', '米饭（蒸）', 'grain', 'chinese', 'CN', 116, 2.6, 25.9, 0.3, 0.3),
    ('Brown rice, cooked', '糙米饭', 'grain', 'western', 'US', 112, 2.6, 23.0, 0.9, 1.8),
    ('Wheat noodles, cooked', '面条（煮）', 'grain', 'chinese', 'CN', 138, 4.5, 28.0, 0.9, 1.2),
    ('Steamed bun (mantou)', '馒头', 'grain', 'chinese', 'CN', 221, 7.0, 47.0, 1.1, 1.3),
    ('Congee', '白粥', 'grain', 'chinese', 'CN', 46, 1.1, 9.9, 0.2, 0.1),
    ('Dumplings, pork', '猪肉水饺', 'grain', 'chinese', 'CN', 240, 9.0, 28.0, 10.0, 1.4),
    ('Kung pao chicken', '宫保鸡丁', 'meat', 'chinese', 'CN', 190, 15.0, 8.0, 11.0, 1.2),
    ('Mapo tofu', '麻婆豆腐', 'vegetable', 'chinese', 'CN', 130, 8.5, 5.0, 8.5, 0.8),
    ('Tomato and egg stir-fry', '番茄炒蛋', 'vegetable', 'chinese', 'CN', 105, 6.0, 4.5, 7.0, 0.9),
    ('Braised pork belly', '红烧肉', 'meat', 'chinese', 'CN', 480, 14.0, 5.0, 45.0, 0.2),
    ('Chicken breast, cooked', '鸡胸肉（熟）', 'meat', 'western', 'US', 165, 31.0, 0.0, 3.6, 0.0),
    ('Chicken thigh, cooked', '鸡腿肉（熟）', 'meat', 'western', 'US', 209, 26.0, 0.0, 10.9, 0.0),
    ('Salmon, cooked', '三文鱼（熟）', 'seafood', 'western', 'NO', 208, 20.0, 0.0, 13.0, 0.0),
    ('Tuna, canned in water', '金枪鱼罐头（水浸）', 'seafood', 'western', 'US', 116, 26.0, 0.0, 0.8, 0.0),
    ('Shrimp, cooked', '虾（熟）', 'seafood', 'chinese', 'CN', 99, 24.0, 0.2, 0.3, 0.0),
    ('Egg, boiled', '水煮蛋', 'egg', 'western', 'US', 155, 13.0, 1.1, 11.0, 0.0),
    ('Egg, fried', '煎蛋', 'egg', 'western', 'US', 196, 13.6, 0.8, 15.0, 0.0),
    ('Tofu, firm', '北豆腐', 'vegetable', 'chinese', 'CN', 144, 15.0, 4.3, 8.7, 2.3),
    ('Soy milk, unsweetened', '无糖豆浆', 'beverage', 'chinese', 'CN', 33, 3.3, 1.7, 1.6, 0.6),
    ('Broccoli, steamed', '西兰花（蒸）', 'vegetable', 'western', 'US', 35, 2.4, 7.2, 0.4, 3.3),
    ('Spinach, raw', '菠菜', 'vegetable', 'western', 'US', 23, 2.9, 3.6, 0.4, 2.2),
    ('Tomato', '番茄', 'vegetable', 'western', 'US', 18, 0.9, 3.9, 0.2, 1.2),
    ('Cucumber', '黄瓜', 'vegetable', 'chinese', 'CN', 15, 0.7, 3.6, 0.1, 0.5),
    ('Avocado', '牛油果', 'fruit', 'western', 'MX', 160, 2.0, 8.5, 14.7, 6.7),
    ('Banana', '香蕉', 'fruit', 'western', 'US', 89, 1.1, 22.8, 0.3, 2.6),
    ('Apple', '苹果', 'fruit', 'western', 'US', 52, 0.3, 13.8, 0.2, 2.4),
    ('Blueberries', '蓝莓', 'fruit', 'western', 'US', 57, 0.7, 14.5, 0.3, 2.4),
    ('Greek yogurt, plain', '希腊酸奶（原味）', 'dairy', 'western', 'GR', 59, 10.0, 3.6, 0.4, 0.0),
    ('Whole milk', '全脂牛奶', 'dairy', 'western', 'US', 61, 3.2, 4.8, 3.3, 0.0),
    ('Cheddar cheese', '切达奶酪', 'dairy', 'western', 'GB', 403, 25.0, 1.3, 33.0, 0.0),
    ('Oats, dry', '燕麦片（干）', 'grain', 'western', 'US', 389, 16.9, 66.3, 6.9, 10.6),
    ('Whole wheat bread', '全麦面包', 'grain', 'western', 'US', 247, 13.0, 41.0, 3.4, 6.0),
    ('Croissant', '牛角包', 'bakery', 'french', 'FR', 406, 8.2, 45.8, 21.0, 2.6),
    ('Sushi, salmon nigiri', '三文鱼寿司', 'mixed', 'japanese', 'JP', 145, 8.0, 20.0, 3.0, 0.3),
    ('Ramen, tonkotsu', '豚骨拉面', 'mixed', 'japanese', 'JP', 155, 7.0, 19.0, 5.5, 0.8),
    ('Miso soup', '味增汤', 'soup', 'japanese', 'JP', 35, 2.2, 3.0, 1.5, 0.6),
    ('Kimchi', '泡菜', 'vegetable', 'korean', 'KR', 15, 1.1, 2.4, 0.5, 1.6),
    ('Bibimbap', '石锅拌饭', 'mixed', 'korean', 'KR', 130, 6.0, 17.0, 4.0, 1.5),
    ('Korean fried chicken', '韩式炸鸡', 'meat', 'korean', 'KR', 290, 20.0, 12.0, 18.0, 0.5),
    ('Pizza, margherita', '玛格丽特披萨', 'fast_food', 'italian', 'IT', 266, 11.0, 33.0, 10.0, 2.3),
    ('Hamburger, beef', '牛肉汉堡', 'fast_food', 'american', 'US', 254, 13.0, 24.0, 12.0, 1.5),
    ('French fries', '薯条', 'fast_food', 'american', 'US', 312, 3.4, 41.0, 15.0, 3.8),
    ('Caesar salad with dressing', '凯撒沙拉', 'salad', 'american', 'US', 190, 6.0, 5.0, 17.0, 1.2),
    ('Olive oil', '橄榄油', 'fat', 'mediterranean', 'ES', 884, 0.0, 0.0, 100.0, 0.0),
    ('Almonds', '巴旦木', 'nut', 'western', 'US', 579, 21.2, 21.6, 49.9, 12.5),
    ('Peanut butter', '花生酱', 'nut', 'american', 'US', 588, 25.0, 20.0, 50.0, 6.0),
    ('Dark chocolate 70%', '黑巧克力 70%', 'snack', 'western', 'BE', 598, 7.8, 45.9, 42.6, 10.9),
    ('Latte, whole milk', '拿铁（全脂）', 'beverage', 'western', 'US', 55, 3.0, 4.5, 3.0, 0.0),
    ('Cola', '可乐', 'beverage', 'american', 'US', 42, 0.0, 10.6, 0.0, 0.0),
    ('Beer, lager', '啤酒', 'beverage', 'western', 'DE', 43, 0.5, 3.6, 0.0, 0.0)
)
insert into public.food_database (
  external_id, name, name_zh, category, cuisine, region,
  kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g, fiber_per_100g,
  is_verified, is_user_created
)
select
  'seed:' || md5(lower(s.name) || '|'),
  s.name, s.name_zh, s.category, s.cuisine, s.region,
  s.kcal, s.protein, s.carbs, s.fat, s.fiber,
  true, false
from seed s
on conflict (external_id) do update set
  name             = excluded.name,
  name_zh          = excluded.name_zh,
  category         = excluded.category,
  cuisine          = excluded.cuisine,
  region           = excluded.region,
  kcal_per_100g    = excluded.kcal_per_100g,
  protein_per_100g = excluded.protein_per_100g,
  carbs_per_100g   = excluded.carbs_per_100g,
  fat_per_100g     = excluded.fat_per_100g,
  fiber_per_100g   = excluded.fiber_per_100g,
  is_verified      = true,
  updated_at       = now();
