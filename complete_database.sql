-- ============================================================================
-- COMPLETE DATABASE SCHEMA FOR Trump (Trump LUXURY BRANDING)
-- Generated strictly from inspection of all existing website files & verified schema:
--   - JS Files: js/admin-panel.js, js/analytics.js, js/api.js, js/cart.js, 
--               js/config.js, js/contact.js, js/index.js, js/login.js, 
--               js/orders.js, js/policy.js, js/product.js, js/profile.js, 
--               js/register.js, js/shared.js, js/shop.js
--   - HTML Pages: 404.html, admin-order.html, admin.html, cart.html, contact.html,
--                 feedbacks.html, index.html, login.html, maintenance.html, 
--                 orders.html, product.html, profile.html, register.html, 
--                 Return and Exchange Policy.html, shop.html
--   - Existing Setup Reference: Trump_FULL_DATABASE_SETUP.sql
-- ============================================================================
-- NOTE ON DASHBOARD TABLES & VIEWS:
-- All 21 objects identified from the Supabase dashboard are mapped below:
--   1.  profiles                  (Table)
--   2.  categories                (Table)
--   3.  products                  (Table)
--   4.  product_images            (Table)
--   5.  orders                    (Table)
--   6.  coupons                   (Table)
--   7.  expenses                  (Table)
--   8.  wishlist_items            (Table)
--   9.  newsletter_subscribers    (Table)
--   10. feedbacks                 (Table)
--   11. contact_messages          (Table)
--   12. activity_logs             (Table)
--   13. site_settings             (Table)
--   14. announcements             (Table)
--   15. navigation_links          (Table)
--   16. analytics_events          (Table)
--   17. car_items / order_items   (Table - see Section 5 & notes)
--   18. analytics_geo_summary     (View)
--   19. analytics_hourly_traffic  (View)
--   20. analytics_page_browsers   (View)
--   21. products_stock_summary    (View)
-- ============================================================================

-- ============================================================================
-- EXTENSIONS
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. PROFILES & ROLES
-- Referenced in: js/api.js (fetchMyProfile, saveProfileRemote, isAdminUid, fetchUsers),
--                js/login.js, js/register.js, js/profile.js, js/admin-panel.js
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
    id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email       TEXT,
    full_name   TEXT,
    phone       TEXT,
    address     TEXT,
    role        TEXT DEFAULT 'customer' CHECK (role IN ('customer', 'admin', 'user')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Safe migrations for existing deployments
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'customer';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Helper function to check admin role safely without RLS recursion
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND LOWER(TRIM(COALESCE(role, ''))) = 'admin'
    );
$$;

DROP POLICY IF EXISTS "profiles_owner_read" ON public.profiles;
CREATE POLICY "profiles_owner_read" 
    ON public.profiles FOR SELECT 
    USING (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_owner_insert" ON public.profiles;
CREATE POLICY "profiles_owner_insert" 
    ON public.profiles FOR INSERT 
    WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_owner_update" ON public.profiles;
CREATE POLICY "profiles_owner_update" 
    ON public.profiles FOR UPDATE 
    USING (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_admin_all" ON public.profiles;
CREATE POLICY "profiles_admin_all" 
    ON public.profiles FOR ALL 
    USING (public.is_admin());


-- Trigger to automatically create a profile when a new user signs up in Supabase Auth
-- Explicitly required & referenced in js/admin-panel.js (line 2150: "trigger handle_new_user")
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, full_name, role)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
        'customer'
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill any existing auth users who do not yet have a profile row
INSERT INTO public.profiles (id, email, full_name, role)
SELECT 
    id, 
    email, 
    COALESCE(raw_user_meta_data->>'full_name', split_part(email, '@', 1)), 
    'customer'
FROM auth.users
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 2. CATEGORIES
-- Referenced in: js/api.js (fetchCategories, adminUpsertCategory),
--                js/index.js, js/shop.js, js/admin-panel.js
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.categories (
    id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
    name        TEXT NOT NULL,
    image       TEXT,
    image_url   TEXT,
    excerpt     TEXT,
    description TEXT,
    sort_order  INTEGER DEFAULT 0,
    visibility  TEXT DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS image TEXT;
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS excerpt TEXT;
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS sort_order INTEGER DEFAULT 0;
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS visibility TEXT DEFAULT 'public';
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "categories_public_read" ON public.categories;
CREATE POLICY "categories_public_read" 
    ON public.categories FOR SELECT 
    USING (TRUE);

DROP POLICY IF EXISTS "categories_admin_all" ON public.categories;
CREATE POLICY "categories_admin_all" 
    ON public.categories FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- ============================================================================
-- 3. PRODUCTS & PRODUCT IMAGES
-- Referenced in: js/api.js (fetchProducts, fetchProductBySlugOrId, adminSaveProduct, 
--                adminDeleteProduct, decrementSizeStock), js/product.js, js/shop.js,
--                js/cart.js, js/index.js, js/admin-panel.js
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.products (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id       Text REFERENCES public.categories(id) ON DELETE SET NULL,
    name              TEXT NOT NULL,
    slug              TEXT UNIQUE,
    description       TEXT DEFAULT '',
    price             NUMERIC(12,2) NOT NULL,
    compare_price     NUMERIC(12,2),
    cost              NUMERIC(12,2) DEFAULT 0,
    stock             INTEGER DEFAULT 0,
    badge             TEXT,
    sizes             TEXT[] DEFAULT '{}',
    size_stocks_json  JSONB DEFAULT '{}'::jsonb,
    size_specs_json   JSONB DEFAULT '{}'::jsonb,
    size_stocks       JSONB DEFAULT '{}'::jsonb,
    size_specs        JSONB DEFAULT '{}'::jsonb,
    image             TEXT,
    images            TEXT[],
    visibility        TEXT DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
    is_featured       BOOLEAN DEFAULT FALSE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS category_id TEXT REFERENCES public.categories(id) ON DELETE SET NULL;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS description TEXT DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS compare_price NUMERIC(12,2);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS cost NUMERIC(12,2) DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stock INTEGER DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS badge TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sizes TEXT[] DEFAULT '{}';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS size_stocks_json JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS size_specs_json JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS size_stocks JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS size_specs JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS image TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS images TEXT[];
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS visibility TEXT DEFAULT 'public';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS is_featured BOOLEAN DEFAULT FALSE;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.product_images (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id  UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    url         TEXT NOT NULL,
    sort_order  INTEGER DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS sort_order INTEGER DEFAULT 0;
ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_images ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "products_public_read" ON public.products;
CREATE POLICY "products_public_read" 
    ON public.products FOR SELECT 
    USING (TRUE);

DROP POLICY IF EXISTS "products_admin_all" ON public.products;
CREATE POLICY "products_admin_all" 
    ON public.products FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "product_images_public_read" ON public.product_images;
CREATE POLICY "product_images_public_read" 
    ON public.product_images FOR SELECT 
    USING (TRUE);

DROP POLICY IF EXISTS "product_images_admin_all" ON public.product_images;
CREATE POLICY "product_images_admin_all" 
    ON public.product_images FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- ============================================================================
-- 4. ORDERS
-- Referenced in: js/api.js (saveOrder, fetchOrders, updateOrderStatus, 
--                updateOrderPayment, adminDeleteOrder, claim_anonymous_order),
--                js/cart.js, js/orders.js, admin-order.html, js/admin-panel.js
-- ============================================================================
-- Note: id is TEXT because orders generate string codes (e.g. 'Trump-92841')
CREATE TABLE IF NOT EXISTS public.orders (
    id                  TEXT PRIMARY KEY,
    user_id             UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    customer_name       TEXT,
    customer_email      TEXT,
    customer_phone      TEXT,
    shipping_address    TEXT,
    governorate_id      TEXT,
    area_id             TEXT,
    date                TEXT,
    status              TEXT NOT NULL DEFAULT 'Pending' 
                        CHECK (status IN ('Pending', 'Processing', 'Shipped', 'Delivered', 'Cancelled', 'Returned')),
    payment_method      TEXT,
    payment_status      TEXT NOT NULL DEFAULT 'Pending' 
                        CHECK (payment_status IN ('Pending', 'Paid', 'Failed', 'Refunded')),
    subtotal            NUMERIC(12,2),
    discount            NUMERIC(12,2) DEFAULT 0,
    shipping            NUMERIC(12,2) DEFAULT 0,
    shipping_fee        NUMERIC(12,2) DEFAULT 0,
    total               NUMERIC(12,2) NOT NULL,
    total_amount        NUMERIC(12,2),
    coupon_code         TEXT,
    items               JSONB NOT NULL DEFAULT '[]'::jsonb,
    payment_proof_url   TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_name TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_email TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_phone TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS shipping_address TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS governorate_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS area_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS date TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'Pending';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_method TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'Pending';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS subtotal NUMERIC(12,2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount NUMERIC(12,2) DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS shipping NUMERIC(12,2) DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS shipping_fee NUMERIC(12,2) DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS total NUMERIC(12,2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS total_amount NUMERIC(12,2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS items JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_proof_url TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "orders_owner_read" ON public.orders;
CREATE POLICY "orders_owner_read" 
    ON public.orders FOR SELECT 
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "orders_owner_update" ON public.orders;
CREATE POLICY "orders_owner_update" 
    ON public.orders FOR UPDATE 
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id); -- Prevents user from re-assigning order to another user_id

DROP POLICY IF EXISTS "orders_insert_public" ON public.orders;
CREATE POLICY "orders_insert_public" 
    ON public.orders FOR INSERT 
    WITH CHECK (TRUE);

DROP POLICY IF EXISTS "orders_admin_all" ON public.orders;
CREATE POLICY "orders_admin_all" 
    ON public.orders FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- ============================================================================
-- 5. ORDER ITEMS & CAR_ITEMS
-- Note: js/orders.js and js/api.js store items inside orders.items as JSONB.
-- In addition, the Supabase schema includes order_items (and the dashboard
-- shows car_items). Both tables are defined below to maintain 100% compatibility.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.order_items (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id      TEXT REFERENCES public.orders(id) ON DELETE CASCADE,
    product_id    UUID REFERENCES public.products(id) ON DELETE SET NULL,
    product_name  TEXT,
    price         NUMERIC(12,2) NOT NULL,
    quantity      INTEGER NOT NULL,
    size          TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "order_items_owner_read" ON public.order_items;
CREATE POLICY "order_items_owner_read" 
    ON public.order_items FOR SELECT 
    USING (EXISTS (SELECT 1 FROM public.orders WHERE id = order_items.order_id AND user_id = auth.uid()));

DROP POLICY IF EXISTS "order_items_insert_public" ON public.order_items;
CREATE POLICY "order_items_insert_public" 
    ON public.order_items FOR INSERT 
    WITH CHECK (TRUE);

DROP POLICY IF EXISTS "order_items_admin_all" ON public.order_items;
CREATE POLICY "order_items_admin_all" 
    ON public.order_items FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- "car_items" appearing in the dashboard list (either a typo for cart_items or legacy cart)
CREATE TABLE IF NOT EXISTS public.car_items (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    product_id    UUID REFERENCES public.products(id) ON DELETE CASCADE,
    size          TEXT,
    quantity      INTEGER NOT NULL DEFAULT 1,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.car_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "car_items_owner_all" ON public.car_items;
CREATE POLICY "car_items_owner_all" 
    ON public.car_items FOR ALL 
    USING (auth.uid() = user_id);

-- ============================================================================
-- 6. COUPONS & EXPENSES
-- Referenced in: js/api.js (fetchCoupons, adminSaveCoupon, adminDeleteCoupon,
--                fetchExpenses, adminSaveExpense, adminDeleteExpense),
--                js/cart.js, js/admin-panel.js
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.coupons (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code              TEXT UNIQUE NOT NULL,
    type              TEXT DEFAULT 'percent' CHECK (type IN ('percent', 'fixed')),
    value             NUMERIC(12,2),
    discount_percent  INTEGER CHECK (discount_percent BETWEEN 0 AND 100),
    discount_amount   NUMERIC(12,2),
    expiry            TEXT,
    expires_at        TIMESTAMPTZ,
    uses              INTEGER DEFAULT 0,
    max_uses          INTEGER DEFAULT 100,
    product_id        UUID REFERENCES public.products(id) ON DELETE SET NULL,
    is_active         BOOLEAN DEFAULT TRUE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS type TEXT DEFAULT 'percent';
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS value NUMERIC(12,2);
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS discount_percent INTEGER;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12,2);
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS expiry TEXT;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS uses INTEGER DEFAULT 0;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS max_uses INTEGER DEFAULT 100;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS product_id UUID REFERENCES public.products(id) ON DELETE SET NULL;
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS public.expenses (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title         TEXT,
    label         TEXT,
    amount        NUMERIC(12,2) NOT NULL,
    category      TEXT,
    expense_date  DATE DEFAULT CURRENT_DATE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS label TEXT;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS amount NUMERIC(12,2);
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS expense_date DATE DEFAULT CURRENT_DATE;

ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "coupons_public_read" ON public.coupons;
CREATE POLICY "coupons_public_read" 
    ON public.coupons FOR SELECT 
    USING (TRUE);

DROP POLICY IF EXISTS "coupons_admin_all" ON public.coupons;
CREATE POLICY "coupons_admin_all" 
    ON public.coupons FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "expenses_admin_all" ON public.expenses;
CREATE POLICY "expenses_admin_all" 
    ON public.expenses FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- ============================================================================
-- 7. WISHLIST & NEWSLETTER
-- Referenced in: js/api.js (fetchWishlistProductIds, wishlistAdd, wishlistRemove,
--                newsletterSubscribe), js/shared.js, js/profile.js, js/index.js
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.wishlist_items (
    user_id     UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    product_id  UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS public.newsletter_subscribers (
    email       TEXT PRIMARY KEY,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.wishlist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.newsletter_subscribers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "wishlist_owner_all" ON public.wishlist_items;
CREATE POLICY "wishlist_owner_all" 
    ON public.wishlist_items FOR ALL 
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "newsletter_public_insert" ON public.newsletter_subscribers;
CREATE POLICY "newsletter_public_insert" 
    ON public.newsletter_subscribers FOR INSERT 
    WITH CHECK (TRUE);

DROP POLICY IF EXISTS "newsletter_admin_read" ON public.newsletter_subscribers;
CREATE POLICY "newsletter_admin_read" 
    ON public.newsletter_subscribers FOR SELECT 
    USING (public.is_admin());

-- ============================================================================
-- 8. FEEDBACKS & CONTACT MESSAGES
-- Referenced in: js/api.js (fetchFeedbacks, fetchFeedbacksAdmin, submitFeedback, 
--                adminSaveFeedback, adminDeleteFeedback, adminToggleFeedbackApproval,
--                saveContactMessage, fetchContactMessages), feedbacks.html, 
--                contact.html, js/contact.js, js/admin-panel.js
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.feedbacks (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    author_name   TEXT NOT NULL DEFAULT 'Anonymous',
    rating        SMALLINT NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
    comment       TEXT NOT NULL DEFAULT '',
    image_url     TEXT,
    is_approved   BOOLEAN NOT NULL DEFAULT FALSE,
    is_hidden     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.contact_messages (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        TEXT,
    email       TEXT,
    message     TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.feedbacks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "feedbacks_public_read" ON public.feedbacks;
CREATE POLICY "feedbacks_public_read" 
    ON public.feedbacks FOR SELECT 
    USING (is_approved = TRUE AND is_hidden = FALSE);

DROP POLICY IF EXISTS "feedbacks_insert_auth" ON public.feedbacks;
CREATE POLICY "feedbacks_insert_auth" 
    ON public.feedbacks FOR INSERT 
    WITH CHECK (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "feedbacks_admin_all" ON public.feedbacks;
CREATE POLICY "feedbacks_admin_all" 
    ON public.feedbacks FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "contact_insert_public" ON public.contact_messages;
CREATE POLICY "contact_insert_public" 
    ON public.contact_messages FOR INSERT 
    WITH CHECK (TRUE);

DROP POLICY IF EXISTS "contact_admin_read" ON public.contact_messages;
CREATE POLICY "contact_admin_read" 
    ON public.contact_messages FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- ============================================================================
-- 9. ACTIVITY LOGS
-- Referenced in: js/api.js (writeLog, fetchLogs), js/admin-panel.js
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.activity_logs (
    id          BIGSERIAL PRIMARY KEY,
    actor_id    UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    actor_name  TEXT,
    action      TEXT NOT NULL,
    entity      TEXT,
    entity_id   TEXT,
    detail      TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "logs_admin_read" ON public.activity_logs;
CREATE POLICY "logs_admin_read" 
    ON public.activity_logs FOR SELECT 
    USING (public.is_admin());

DROP POLICY IF EXISTS "logs_insert_any" ON public.activity_logs;
CREATE POLICY "logs_insert_any" 
    ON public.activity_logs FOR INSERT 
    WITH CHECK (TRUE);

-- ============================================================================
-- 10. CMS: SITE SETTINGS, ANNOUNCEMENTS, NAVIGATION LINKS
-- Referenced in: js/api.js (getSiteSetting, getMaintenanceSetting, adminSetSiteSetting,
--                fetchAnnouncements, adminUpsertAnnouncement, fetchNavigationLinks),
--                js/shared.js, js/admin-panel.js, maintenance.html, index.html
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.site_settings (
    key         TEXT PRIMARY KEY,
    value       TEXT,
    updated_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.announcements (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message     TEXT NOT NULL,
    link_url    TEXT,
    sort_order  INTEGER DEFAULT 0,
    is_active   BOOLEAN DEFAULT TRUE,
    created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.navigation_links (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    label       TEXT NOT NULL,
    href        TEXT NOT NULL,
    zone        TEXT DEFAULT 'primary_nav',
    sort_order  INTEGER DEFAULT 0,
    created_at  TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.navigation_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "site_settings_public_read" ON public.site_settings;
CREATE POLICY "site_settings_public_read" 
    ON public.site_settings FOR SELECT 
    USING (TRUE);

DROP POLICY IF EXISTS "site_settings_admin_all" ON public.site_settings;
CREATE POLICY "site_settings_admin_all" 
    ON public.site_settings FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "announcements_public_read" ON public.announcements;
CREATE POLICY "announcements_public_read" 
    ON public.announcements FOR SELECT 
    USING (TRUE);

DROP POLICY IF EXISTS "announcements_admin_all" ON public.announcements;
CREATE POLICY "announcements_admin_all" 
    ON public.announcements FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "navigation_links_public_read" ON public.navigation_links;
CREATE POLICY "navigation_links_public_read" 
    ON public.navigation_links FOR SELECT 
    USING (TRUE);

DROP POLICY IF EXISTS "navigation_links_admin_all" ON public.navigation_links;
CREATE POLICY "navigation_links_admin_all" 
    ON public.navigation_links FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- ============================================================================
-- 11. BEHAVIORAL ANALYTICS EVENTS
-- Referenced in: js/analytics.js (trackPageView, trackProductView, trackProductExit),
--                js/api.js (saveAnalyticsEvent, fetchAnalyticsData, adminClearTodayAnalytics)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.analytics_events (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type    TEXT NOT NULL DEFAULT 'page_view',
    product_id    TEXT,
    product_name  TEXT,
    session_id    TEXT,
    duration_sec  INTEGER,
    page          TEXT,
    page_path     TEXT,
    ip_address    TEXT,
    city          TEXT,
    country       TEXT,
    country_code  TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS event_type TEXT NOT NULL DEFAULT 'page_view';
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS product_id TEXT;
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS product_name TEXT;
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS session_id TEXT;
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS duration_sec INTEGER;
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS page TEXT;
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS page_path TEXT;
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS ip_address TEXT;
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS country TEXT;
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS country_code TEXT;
ALTER TABLE public.analytics_events ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.analytics_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "analytics_public_insert" ON public.analytics_events;
CREATE POLICY "analytics_public_insert" 
    ON public.analytics_events FOR INSERT 
    WITH CHECK (TRUE);

DROP POLICY IF EXISTS "analytics_admin_all" ON public.analytics_events;
CREATE POLICY "analytics_admin_all" 
    ON public.analytics_events FOR ALL 
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

-- Performance indexes for analytics queries
CREATE INDEX IF NOT EXISTS idx_analytics_created_at ON public.analytics_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analytics_event_type ON public.analytics_events(event_type);
CREATE INDEX IF NOT EXISTS idx_analytics_session_id ON public.analytics_events(session_id);
CREATE INDEX IF NOT EXISTS idx_analytics_product_id ON public.analytics_events(product_id);

-- ============================================================================
-- 12. ANALYTICS & PRODUCT VIEWS (DASHBOARD VIEWS)
-- These views correspond to the dashboard items verified from analytics queries:
--   - analytics_geo_summary
--   - analytics_hourly_traffic
--   - analytics_page_browsers
--   - products_stock_summary
-- ============================================================================

-- 12.1 analytics_geo_summary
CREATE OR REPLACE VIEW public.analytics_geo_summary
WITH (security_invoker = true) AS
SELECT 
    COALESCE(city, 'Unknown') AS city,
    COALESCE(country, 'Unknown') AS country,
    COALESCE(country_code, '??') AS country_code,
    COUNT(DISTINCT session_id) AS sessions,
    COUNT(DISTINCT ip_address) AS unique_ips,
    MAX(created_at) AS last_seen
FROM public.analytics_events
GROUP BY COALESCE(city, 'Unknown'), COALESCE(country, 'Unknown'), COALESCE(country_code, '??');

-- 12.2 analytics_hourly_traffic
CREATE OR REPLACE VIEW public.analytics_hourly_traffic
WITH (security_invoker = true) AS
SELECT 
    DATE_TRUNC('hour', created_at) AS hour_timestamp,
    EXTRACT(HOUR FROM created_at) AS hour_of_day,
    COUNT(DISTINCT session_id) AS sessions,
    COUNT(*) AS total_events
FROM public.analytics_events
GROUP BY DATE_TRUNC('hour', created_at), EXTRACT(HOUR FROM created_at);

-- 12.3 analytics_page_browsers
CREATE OR REPLACE VIEW public.analytics_page_browsers
WITH (security_invoker = true) AS
SELECT 
    COALESCE(page_path, page, 'unknown') AS page_path,
    COUNT(DISTINCT session_id) AS sessions,
    COUNT(*) AS page_views
FROM public.analytics_events
WHERE event_type = 'page_view'
GROUP BY COALESCE(page_path, page, 'unknown');

-- 12.4 products_stock_summary
CREATE OR REPLACE VIEW public.products_stock_summary
WITH (security_invoker = true) AS
SELECT 
    p.id,
    p.name,
    p.slug,
    p.category_id,
    c.name AS category_name,
    p.price,
    p.cost,
    p.stock,
    p.visibility,
    p.size_stocks_json,
    p.sizes,
    p.created_at
FROM public.products p
LEFT JOIN public.categories c ON c.id = p.category_id;

-- ============================================================================
-- 13. RPC FUNCTIONS REQUIRED BY FRONTEND & ADMIN
-- ============================================================================

-- 13.1 Decrement stock atomically per size
-- Called by: js/api.js (decrementSizeStock)
CREATE OR REPLACE FUNCTION public.decrement_size_stock(
    p_product_id TEXT,
    p_size TEXT,
    p_qty INTEGER
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_pid UUID;
    v_stocks JSONB;
    v_sizes TEXT[];
    v_current_size_stock INTEGER;
    v_new_size_stock INTEGER;
    v_total_stock INTEGER := 0;
    v_size_key TEXT;
    v_qty INTEGER;
BEGIN
    v_pid := p_product_id::UUID;
    v_qty := GREATEST(1, COALESCE(p_qty, 1));

    SELECT size_stocks_json, sizes
    INTO v_stocks, v_sizes
    FROM public.products
    WHERE id = v_pid
    FOR UPDATE;

    IF v_stocks IS NULL THEN
        v_stocks := '{}'::jsonb;
    END IF;

    -- Decrement target size stock
    v_current_size_stock := COALESCE((v_stocks->>p_size)::INTEGER, 0);
    v_new_size_stock := GREATEST(0, v_current_size_stock - v_qty);
    v_stocks := jsonb_set(v_stocks, ARRAY[p_size], to_jsonb(v_new_size_stock));

    -- Recalculate total stock
    IF array_length(v_sizes, 1) > 0 THEN
        FOREACH v_size_key IN ARRAY v_sizes LOOP
            v_total_stock := v_total_stock + GREATEST(0, COALESCE((v_stocks->>v_size_key)::INTEGER, 0));
        END LOOP;
    ELSE
        SELECT COALESCE(SUM(value::text::integer), 0)
        INTO v_total_stock
        FROM jsonb_each_text(v_stocks);
    END IF;

    UPDATE public.products
    SET 
        size_stocks_json = v_stocks,
        size_stocks = v_stocks,
        stock = v_total_stock,
        updated_at = NOW()
    WHERE id = v_pid;
END;
$$;

-- 13.2 Increment coupon usage
-- Called by: js/api.js (saveOrder)
CREATE OR REPLACE FUNCTION public.increment_coupon_usage(p_code TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.coupons
    SET uses = COALESCE(uses, 0) + 1
    WHERE LOWER(code) = LOWER(TRIM(p_code));
END;
$$;

-- 13.3 Claim anonymous guest order after user signs up / signs in
-- Called by: js/api.js (claimPendingAnonymousOrder), js/login.js, js/register.js
CREATE OR REPLACE FUNCTION public.claim_anonymous_order(
    p_order_id TEXT,
    p_from_uid TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_target_uid UUID;
    v_updated_rows INTEGER;
BEGIN
    v_target_uid := auth.uid();
    IF v_target_uid IS NULL THEN
        RETURN FALSE;
    END IF;

    UPDATE public.orders
    SET user_id = v_target_uid
    WHERE id = p_order_id
      AND (user_id IS NULL OR user_id = p_from_uid::UUID);

    GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
    RETURN (v_updated_rows > 0);
END;
$$;

-- ============================================================================
-- 14. AUTOMATIC AUDIT LOGGING TRIGGER
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_log_activity()
RETURNS TRIGGER 
LANGUAGE plpgsql 
SECURITY DEFINER 
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.activity_logs (actor_id, action, entity, entity_id, detail)
    VALUES (
        auth.uid(),
        TG_OP || '_' || UPPER(TG_TABLE_NAME),
        TG_TABLE_NAME, 
        CASE WHEN TG_OP = 'DELETE' THEN OLD.id::TEXT ELSE NEW.id::TEXT END,
        CASE 
            WHEN TG_OP = 'DELETE' THEN 'Deleted ' || TG_TABLE_NAME
            WHEN TG_OP = 'INSERT' THEN 'Created ' || TG_TABLE_NAME
            ELSE 'Modified ' || TG_TABLE_NAME 
        END
    );
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS tr_log_orders ON public.orders;
CREATE TRIGGER tr_log_orders AFTER INSERT OR UPDATE OR DELETE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.fn_log_activity();

DROP TRIGGER IF EXISTS tr_log_products ON public.products;
CREATE TRIGGER tr_log_products AFTER INSERT OR UPDATE OR DELETE ON public.products FOR EACH ROW EXECUTE FUNCTION public.fn_log_activity();

DROP TRIGGER IF EXISTS tr_log_feedbacks ON public.feedbacks;
CREATE TRIGGER tr_log_feedbacks AFTER INSERT OR UPDATE OR DELETE ON public.feedbacks FOR EACH ROW EXECUTE FUNCTION public.fn_log_activity();

DROP TRIGGER IF EXISTS tr_log_coupons ON public.coupons;
CREATE TRIGGER tr_log_coupons AFTER INSERT OR UPDATE OR DELETE ON public.coupons FOR EACH ROW EXECUTE FUNCTION public.fn_log_activity();

-- ============================================================================
-- 15. STORAGE BUCKETS & POLICIES
-- Referenced in: js/api.js (uploadProductImageBlob, uploadSiteImageBlob, 
--                uploadOrderProofBlob, uploadFeedbackImageBlob)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public) 
VALUES ('order-proofs', 'order-proofs', TRUE)
ON CONFLICT (id) DO UPDATE SET public = TRUE;

INSERT INTO storage.buckets (id, name, public) 
VALUES ('product-images', 'product-images', TRUE)
ON CONFLICT (id) DO UPDATE SET public = TRUE;

INSERT INTO storage.buckets (id, name, public) 
VALUES ('feedback-images', 'feedback-images', TRUE)
ON CONFLICT (id) DO UPDATE SET public = TRUE;

-- Storage policies for order-proofs
DROP POLICY IF EXISTS "Public uploads to order-proofs" ON storage.objects;
CREATE POLICY "Public uploads to order-proofs" 
    ON storage.objects FOR INSERT 
    WITH CHECK (bucket_id = 'order-proofs');

DROP POLICY IF EXISTS "Public read order-proofs" ON storage.objects;
CREATE POLICY "Public read order-proofs" 
    ON storage.objects FOR SELECT 
    USING (bucket_id = 'order-proofs');

DROP POLICY IF EXISTS "Admin full access order-proofs" ON storage.objects;
CREATE POLICY "Admin full access order-proofs" 
    ON storage.objects FOR ALL 
    USING (bucket_id = 'order-proofs' AND public.is_admin());

-- Storage policies for product-images
DROP POLICY IF EXISTS "Public read product-images" ON storage.objects;
CREATE POLICY "Public read product-images" 
    ON storage.objects FOR SELECT 
    USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS "Admin uploads product-images" ON storage.objects;
CREATE POLICY "Admin uploads product-images" 
    ON storage.objects FOR INSERT 
    WITH CHECK (bucket_id = 'product-images' AND public.is_admin());

DROP POLICY IF EXISTS "Admin full access product-images" ON storage.objects;
CREATE POLICY "Admin full access product-images" 
    ON storage.objects FOR ALL 
    USING (bucket_id = 'product-images' AND public.is_admin());

-- Storage policies for feedback-images
DROP POLICY IF EXISTS "Public read feedback-images" ON storage.objects;
CREATE POLICY "Public read feedback-images" 
    ON storage.objects FOR SELECT 
    USING (bucket_id = 'feedback-images');

DROP POLICY IF EXISTS "Auth uploads feedback-images" ON storage.objects;
CREATE POLICY "Auth uploads feedback-images" 
    ON storage.objects FOR INSERT 
    WITH CHECK (bucket_id = 'feedback-images' AND auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "Admin full access feedback-images" ON storage.objects;
CREATE POLICY "Admin full access feedback-images" 
    ON storage.objects FOR ALL 
    USING (bucket_id = 'feedback-images' AND public.is_admin());

-- ============================================================================
-- 16. SUPABASE REALTIME REPLICATION CONFIGURATION
-- Configures real-time listener updates for dynamic tables used in js/api.js
-- ============================================================================
DO $$
DECLARE
    t_name TEXT;
    tables_list TEXT[] := ARRAY[
        'products', 
        'product_images',
        'categories',
        'orders', 
        'order_items',
        'profiles', 
        'expenses', 
        'coupons', 
        'feedbacks', 
        'contact_messages',
        'wishlist_items',
        'analytics_events', 
        'site_settings', 
        'announcements', 
        'navigation_links',
        'activity_logs'
    ];
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        CREATE PUBLICATION supabase_realtime;
    END IF;

    FOREACH t_name IN ARRAY tables_list LOOP
        BEGIN
            EXECUTE FORMAT('ALTER PUBLICATION supabase_realtime ADD TABLE %I', t_name);
        EXCEPTION
            WHEN duplicate_object THEN
                NULL;
            WHEN OTHERS THEN
                NULL;
        END;

        BEGIN
            EXECUTE FORMAT('ALTER TABLE %I REPLICA IDENTITY FULL', t_name);
        EXCEPTION
            WHEN OTHERS THEN
                NULL;
        END;
    END LOOP;
END;
$$;

-- ============================================================================
-- 17. SCHEMA, TABLE, VIEW, SEQUENCE & FUNCTION GRANTS
-- Required for PostgREST / Supabase client access (prevents 42501 permission
-- denied errors before RLS policies are evaluated).
-- ============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Service role full access
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL ROUTINES IN SCHEMA public TO service_role;

-- Authenticated role: table DML is gated by RLS policies on every table
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

-- Anonymous storefront & guest checkout privileges (gated by RLS policies)
GRANT SELECT ON
    public.categories,
    public.products,
    public.product_images,
    public.coupons,
    public.feedbacks,
    public.site_settings,
    public.announcements,
    public.navigation_links,
    public.products_stock_summary
TO anon;

GRANT INSERT ON
    public.orders,
    public.order_items,
    public.contact_messages,
    public.newsletter_subscribers,
    public.analytics_events,
    public.activity_logs
TO anon;

-- RPC function execution privileges
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decrement_size_stock(TEXT, TEXT, INTEGER) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_coupon_usage(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_anonymous_order(TEXT, TEXT) TO authenticated;


