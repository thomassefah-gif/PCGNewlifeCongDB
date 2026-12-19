-- The congregation requested permanent removal of all historical contributions
-- in these categories, including records that have no matching finance entry.
DELETE FROM public.contributions
WHERE category IN ('Tithe', 'Welfare Dues', 'Sunday Offering', 'Harvest Seed');
