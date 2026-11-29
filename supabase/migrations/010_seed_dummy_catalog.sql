-- =============================================================================
-- Souq Al-Asli — Migration 010: Idempotent Dummy Marketplace Catalog Seed
-- =============================================================================
-- Populates 900 realistic dummy spare-part listings:
--   * All 21 part categories & all 180 part types (5 distinct products per type)
--   * Distributed across 20 Egyptian vehicle make/model combinations (including
--     all 11 existing models plus popular Egypt market models)
--   * Distributed across 6 diverse sellers with different settings:
--       - 3 Verified sellers (is_verified = true) & 3 Standard sellers
--       - 3 Inventory-tracked sellers (track_inventory = true) & 3 untracked
--       - Distinct Cairo & Giza areas, warranties (7/14/21/30 days),
--         delivery terms, return policies, conditions, and origins
--   * Safe & idempotent: uses ON CONFLICT (seller_id, external_key) DO UPDATE
--     and skips cleanly on empty Supabase Preview branches without seed sellers.
--
-- To remove all seeded dummy listings before public launch:
--   DELETE FROM public.listings WHERE external_key LIKE 'dummy-seed-v1-%';
-- =============================================================================

DO $$
DECLARE
  v_sellers RECORD;
  v_seller_ids UUID[];
  v_seller_stores TEXT[];
  v_seller_phones TEXT[];
  v_seller_locations TEXT[];
  v_seller_tracked BOOLEAN[];
  v_seller_warranty INTEGER[];
  v_seller_delivery TEXT[];
  v_seller_return TEXT[];
  v_seller_count INTEGER := 0;

  v_vehicles JSONB := '[
    {"make":"toyota","model":"corolla_e170","ar":"تويوتا كورولا","year":"2014-2019","code":"TOY-COR"},
    {"make":"toyota","model":"yaris","ar":"تويوتا ياريس","year":"2015-2021","code":"TOY-YAR"},
    {"make":"hyundai","model":"elantra_ad","ar":"هيونداي إلنترا AD","year":"2016-2020","code":"HYU-ELA"},
    {"make":"hyundai","model":"elantra_hd","ar":"هيونداي إلنترا HD","year":"2013-2023","code":"HYU-ELH"},
    {"make":"kia","model":"cerato_yd","ar":"كيا سيراتو K3","year":"2014-2018","code":"KIA-CER"},
    {"make":"kia","model":"sportage","ar":"كيا سبورتاج","year":"2017-2024","code":"KIA-SPT"},
    {"make":"nissan","model":"sunny_n17","ar":"نيسان صني N17","year":"2014-2024","code":"NIS-SUN"},
    {"make":"nissan","model":"qashqai","ar":"نيسان قشقاي","year":"2015-2023","code":"NIS-QAS"},
    {"make":"nissan","model":"juke","ar":"نيسان جوك","year":"2014-2022","code":"NIS-JUK"},
    {"make":"mitsubishi","model":"lancer_shark","ar":"ميتسوبيشي لانسر شارك","year":"2009-2018","code":"MIT-LAN"},
    {"make":"mitsubishi","model":"attrage","ar":"ميتسوبيشي أتراج","year":"2015-2023","code":"MIT-ATT"},
    {"make":"suzuki","model":"vitara","ar":"سوزوكي فيتارا","year":"2016-2023","code":"SUZ-VIT"},
    {"make":"suzuki","model":"swift","ar":"سوزوكي سويفت","year":"2014-2022","code":"SUZ-SWF"},
    {"make":"chevrolet","model":"optra_new","ar":"شيفروليه نيو أوبترا","year":"2015-2023","code":"CHV-OPT"},
    {"make":"chevrolet","model":"aveo","ar":"شيفروليه أفيو","year":"2012-2020","code":"CHV-AVE"},
    {"make":"mg","model":"mg_5","ar":"إم جي 5","year":"2020-2024","code":"MG-5"},
    {"make":"mg","model":"mg_zs","ar":"إم جي ZS","year":"2019-2024","code":"MG-ZS"},
    {"make":"chery","model":"arrizo_5","ar":"شيري أريزو 5","year":"2019-2024","code":"CHR-AR5"},
    {"make":"chery","model":"tiggo_7","ar":"شيري تيجو 7","year":"2019-2024","code":"CHR-TG7"},
    {"make":"fiat","model":"tipo","ar":"فيات تيبو","year":"2018-2024","code":"FIA-TIP"}
  ]'::jsonb;

  v_catalog JSONB := '[
    {"cat":"محرك","base":5200,"bg":"0f172a","fg":"f8fafc","subs":["طقم كاتينة","جنزير كاتينة","شداد الكاتينة","موتور كامل","رأس سلندر (وش سلندر)","عمود كرنك","بستم وشنبر","طقم جوانات","طرمبة زيت","طرمبة بنزين","بوجيهات وكويلات","تيربو","مانيفولد (سحب / طرد)","كراسي موتور"]},
    {"cat":"عفشة","base":2600,"bg":"1e293b","fg":"e2e8f0","subs":["مساعدين أمامي","مساعدين خلفي","قاعدة مساعد","مقصات","كورة عجل (رولمان)","مفصلات (روتيلات)","جلب وبطانات","سوست","دركسيون (جريدة)","طرمبة دركسيون","كمرة أمامية","عمود توازن (استابلايزر) وأسطمبات","كوبلن"]},
    {"cat":"كهرباء","base":2100,"bg":"172554","fg":"dbeafe","subs":["دينامو","كتاوت دينامو","مارش","بوبينة","مفاتيح الكهرباء (كوموديتور)","موتور سلك الإزاز","موتور مساحات","علبة فيوزات","ضفيرة كهرباء","فيش وسوكتات","كلاكس","ريلاي"]},
    {"cat":"فرامل","base":1650,"bg":"3b0764","fg":"f3e8ff","subs":["تيل فرامل أمامي","تيل فرامل خلفي","تيل طنابير (فحمات خلفي)","دسكات فرامل","كاليبر","طنابير","طرمبة فرامل (ماستر)","سيرفو فرامل (هيدروفاك)","كابل فرامل يد","حساس ABS","وحدة ABS"]},
    {"cat":"زيوت وفلاتر","base":650,"bg":"064e3b","fg":"d1fae5","subs":["زيت الموتور","فلتر زيت","فلتر هوا","فلتر بنزين","فلتر مكيف (كابينة)","فلتر جير","زيت جير","زيت فرامل"]},
    {"cat":"تكييف","base":3400,"bg":"0c4a6e","fg":"e0f2fe","subs":["كمبروسر تكييف","مغناطيس الكمبروسر","سير الكمبروسر","كوندنسر (رديتير تكييف)","دراير (فلتر مجفف)","إيفابوريتور (ثلاجة)","كلاتش الكمبروسر","حساس تكييف","بلوور (موتور مروحة داخلية)","مواسير التكييف","لوحة تحكم التكييف"]},
    {"cat":"فوانيس وكشافات","base":2900,"bg":"451a03","fg":"fef3c7","subs":["فانوس أمامي","فانوس خلفي","كشاف ضباب","فانوس جانبي (سيجنال)","إضاءة نهارية DRL","لمبات زينون / LED","بالاست زينون","فانوس شنطة","ضوء فرامل ثالث","غطاء فانوس"]},
    {"cat":"رديتير وتبريد","base":2200,"bg":"164e63","fg":"cffafe","subs":["رادياتير","موتور مروحة الرادياتير","طلمبة مياه","خزان مياه (طاسة)","غطاء رديتير","ثرموستات","خراطيم","كولر زيت","مروحة كاملة","حساس حرارة"]},
    {"cat":"صاج ودوكو","base":4600,"bg":"3f3f46","fg":"f4f4f5","subs":["إكصدام أمامي","إكصدام خلفي","عارضة إكصدام","كبوت","رفرف","باب (أمامي / خلفي)","باب شنطة","شاسيه","ركن","عتبة (سلة)","سقف"]},
    {"cat":"إكسسوارات وقطع بلاستيك","base":1100,"bg":"1e1b4b","fg":"e0e7ff","subs":["غطاء كبوت","جلدات (مساند)","دواسات","سجاد","موديولات بلاستيك داخلي","سبويلر","شبكة أمامية (جريل)","شنط سقف","ستائر"]},
    {"cat":"زجاج ومرايات","base":2400,"bg":"134e4a","fg":"ccfbf1","subs":["مراية جانبية","إزاز مراية","إزاز قدام (بربريز)","إزاز باب","إزاز خلفي","إزاز جانبي صغير","مساحات (ريش)","ماكينة رفع الإزاز","جلدة إزاز"]},
    {"cat":"كمبيوتر سيارات","base":3800,"bg":"312e81","fg":"e0e7ff","subs":["حساس أكسجين","كمبيوتر العربية (ECU)","حساس كرنك","حساس ضغط الهواء (MAP)","حساس حرارة","حساس سرعة","حساس كامشافت","كمبيوتر الجير","كمبيوتر البدي","حساسات ركن (باركنج سنسور)"]},
    {"cat":"إطارات","base":3100,"bg":"27272a","fg":"e4e4e7","subs":["كاوتش","كاوتش استبن","كاوتش مستعمل","جنط ألومنيوم","جنط صاج","طقم 4 كاوتش","غطاء جنط","مسامير جنط"]},
    {"cat":"بطاريات","base":2950,"bg":"422006","fg":"fef9c3","subs":["بطارية سائلة","بطارية جافة","بطارية AGM","بطارية ديب سايكل","شاحن بطارية","كابلات تقوية","قواعد بطارية","أقطاب بطارية"]},
    {"cat":"مفاتيح وريموتات","base":1400,"bg":"1f2937","fg":"f3f4f6","subs":["مفتاح ريموت","مفتاح شفرة (immobilizer)","كارت ذكي (Keyless)","غلاف مفتاح","بطارية ريموت","قفل كونتاكت (سوكت)","قفل باب"]},
    {"cat":"ناقل الحركة (جير)","base":9500,"bg":"4c0519","fg":"ffe4e6","subs":["جير أوتوماتيك","جير مانيوال","طقم دبرياج","فلايويل","عمود كردان","ديفرنس","سير جير"]},
    {"cat":"عادم","base":2700,"bg":"292524","fg":"f5f5f4","subs":["شكمان","كاتاليزر","شكمان وسط","مانيفولد عادم","حساس عادم"]},
    {"cat":"داخلية وتابلوه","base":3300,"bg":"3b1d14","fg":"ffedd5","subs":["تابلوه","كراسي","طارة (دركسيون)","عداد","فتحات تكييف","كونسول"]},
    {"cat":"أبواب وأقفال","base":1450,"bg":"14532d","fg":"dcfce7","subs":["قفل باب","مقبض خارجي","موتور قفل مركزي","رافعة إزاز"]},
    {"cat":"نظام الوقود","base":2650,"bg":"450a0a","fg":"fee2e2","subs":["تانك بنزين","طرمبة بنزين","بخاخات (انجكتور)","دلتا"]},
    {"cat":"سيور وجنازير","base":950,"bg":"0f172a","fg":"bae6fd","subs":["سير ماكينة","سير مساعد","بكر شد"]}
  ]'::jsonb;

  v_sources TEXT[] := ARRAY[
    'وارد اليابان - أصلي استيراد',
    'وارد كوريا - أصلي استيراد',
    'وارد الإمارات - أصلي مفحوص',
    'أوروبي أصلي استيراد',
    'تايواني - درجة أولى ممتازة',
    'أصلي فك من عربية كسر زيرو'
  ];

  v_conditions TEXT[] := ARRAY[
    'استيراد كسر زيرو - حالة ممتازة 95%',
    'أصلي مستعمل بحالة المصنع بدون أي إصلاحات',
    'استيراد مفحوص بالكامل وجاهز للتركيب المباشر',
    'جديد بالكرتونة - مطابق للمواصفات القياسية',
    'استيراد نظيف جداً مع فيديو فحص قبل الشحن'
  ];

  v_evidences TEXT[] := ARRAY[
    'مختوم برقم القطعة الأصلي ومطابق لرقم الشاسيه (VIN)',
    'فيديو فحص كامل للقطعة وتصوير الكود قبل الشحن',
    'مفحوص على جهاز الاختبار الفني قبل التسليم',
    'مرفق كود القطعة الأصلي للمطابقة مع الميكانيكي قبل الدفع',
    'ضمان مطابقة كامل لرقم الموتور والموديل'
  ];

  v_cat_obj JSONB;
  v_sub TEXT;
  v_veh JSONB;
  v_cat_idx INTEGER := 0;
  v_sub_idx INTEGER := 0;
  v_item_idx INTEGER := 0;
  v_slot INTEGER;
  v_s_pos INTEGER;
  v_v_pos INTEGER;
  v_base_price NUMERIC;
  v_price NUMERIC;
  v_qty INTEGER;
  v_part_code TEXT;
  v_ext_key TEXT;
  v_part_title TEXT;
  v_photo_url TEXT;
  v_veh_count INTEGER := jsonb_array_length(v_vehicles);
BEGIN
  -- Mark 3 of the 6 seed sellers as Verified (leaving 3 unverified for realistic mix)
  UPDATE public.seller_profiles
  SET is_verified = true
  WHERE phone IN ('01099001001', '01199001002', '01599001004');

  UPDATE public.seller_profiles
  SET is_verified = false
  WHERE phone IN ('01299001003', '01099001005', '01199001006');

  -- Collect our 6 seed sellers in deterministic order
  FOR v_sellers IN
    SELECT
      id,
      store_name,
      phone,
      coalesce(nullif(btrim(governorate || '، ' || coalesce(area, '')), '،'), 'القاهرة الكبرى') AS loc,
      track_inventory
    FROM public.seller_profiles
    WHERE phone IN ('01099001001', '01199001002', '01299001003', '01599001004', '01099001005', '01199001006')
    ORDER BY phone
  LOOP
    v_seller_count := v_seller_count + 1;
    v_seller_ids := array_append(v_seller_ids, v_sellers.id);
    v_seller_stores := array_append(v_seller_stores, v_sellers.store_name);
    v_seller_phones := array_append(v_seller_phones, v_sellers.phone);
    v_seller_locations := array_append(v_seller_locations, v_sellers.loc);
    v_seller_tracked := array_append(v_seller_tracked, v_sellers.track_inventory);

    v_seller_warranty := array_append(v_seller_warranty,
      CASE v_seller_count
        WHEN 1 THEN 30
        WHEN 2 THEN 14
        WHEN 3 THEN 14
        WHEN 4 THEN 21
        WHEN 5 THEN 7
        ELSE 14
      END
    );
    v_seller_delivery := array_append(v_seller_delivery,
      CASE v_seller_count
        WHEN 1 THEN 'توصيل سريع داخل القاهرة والجيزة خلال 24 ساعة مع فيديو فحص قبل الشحن'
        WHEN 2 THEN 'شحن في نفس اليوم داخل القاهرة الكبرى والدفع عند الاستلام بعد المعاينة'
        WHEN 3 THEN 'استلام من المحل في فيصل أو توصيل للورشة داخل الجيزة والقاهرة'
        WHEN 4 THEN 'توصيل مؤمّن لجميع مناطق 6 أكتوبر والجيزة والقاهرة مع مطابقة الكود'
        WHEN 5 THEN 'توصيل داخل القاهرة الكبرى أو تركيب وفحص بالمعادي'
        ELSE 'شحن سريع لجميع أنحاء القاهرة والجيزة مع تصوير فيديو كامل قبل الخروج'
      END
    );
    v_seller_return := array_append(v_seller_return,
      CASE v_seller_count
        WHEN 1 THEN 'ضمان تجربة 30 يوماً مع حق الاستبدال أو استرداد كامل المبلغ'
        WHEN 2 THEN 'ضمان تجربة 14 يوماً ضد أي عيب فني أو عدم مطابقة'
        WHEN 3 THEN 'ضمان 14 يوماً للتجربة عند الميكانيكي بشرط بقاء الختم'
        WHEN 4 THEN 'ضمان تجربة 21 يوماً مع استبدال فوري في حال عدم التوافق'
        WHEN 5 THEN 'ضمان فحص وتجربة 7 أيام مع استرجاع فوري'
        ELSE 'ضمان تجربة 14 يوماً شامل الاستبدال أو الاسترجاع'
      END
    );
  END LOOP;

  -- Skip cleanly on fresh/empty Preview branches where seed seller accounts do not exist
  IF v_seller_count = 0 THEN
    RETURN;
  END IF;

  -- Generate 5 products for every single part type across all 21 categories (180 * 5 = 900 listings)
  FOR v_cat_obj IN SELECT * FROM jsonb_array_elements(v_catalog)
  LOOP
    v_cat_idx := v_cat_idx + 1;
    v_sub_idx := 0;

    FOR v_sub IN SELECT value FROM jsonb_array_elements_text(v_cat_obj -> 'subs')
    LOOP
      v_sub_idx := v_sub_idx + 1;

      FOR v_slot IN 1..5
      LOOP
        v_item_idx := v_item_idx + 1;
        v_s_pos := ((v_cat_idx + v_sub_idx + v_slot - 2) % v_seller_count) + 1;
        v_v_pos := ((v_item_idx - 1) % v_veh_count);
        v_veh := v_vehicles -> v_v_pos;

        v_base_price := (v_cat_obj ->> 'base')::NUMERIC;
        -- Adjust realistic pricing for high-ticket subparts
        IF v_sub IN ('موتور كامل', 'جير أوتوماتيك', 'شاسيه') THEN
          v_base_price := v_base_price * 5.2;
        ELSIF v_sub IN ('جير مانيوال', 'تيربو', 'كمبيوتر العربية (ECU)', 'كمبروسر تكييف', 'دركسيون (جريدة)', 'تابلوه') THEN
          v_base_price := v_base_price * 1.9;
        ELSIF v_sub LIKE 'فلتر%' OR v_sub LIKE 'غطاء%' OR v_sub IN ('ريلاي', 'كلاكس', 'فيش وسوكتات', 'مسامير جنط', 'بطارية ريموت', 'جلدة إزاز') THEN
          v_base_price := GREATEST(250, round(v_base_price * 0.35));
        END IF;

        v_price := round((v_base_price * (0.78 + (v_slot * 0.11) + ((v_sub_idx % 4) * 0.05))) / 50.0) * 50;
        v_qty := CASE WHEN v_seller_tracked[v_s_pos] THEN ((v_item_idx % 9) + 2) ELSE ((v_item_idx % 5) + 1) END;
        v_part_code := (v_veh ->> 'code') || '-' || lpad(v_cat_idx::TEXT, 2, '0') || lpad(v_sub_idx::TEXT, 2, '0') || '-' || v_slot::TEXT;
        v_ext_key := 'dummy-seed-v1-c' || lpad(v_cat_idx::TEXT, 2, '0') || '-s' || lpad(v_sub_idx::TEXT, 2, '0') || '-n' || v_slot::TEXT;
        v_part_title := v_sub || ' ' || (v_veh ->> 'ar') || ' ' || (v_veh ->> 'year') || ' أصلي';
        v_photo_url := 'https://placehold.co/600x400/' || (v_cat_obj ->> 'bg') || '/' || (v_cat_obj ->> 'fg') || '?text=' || v_part_code;

        INSERT INTO public.listings (
          seller_id,
          seller_profile_id,
          external_key,
          part_name,
          part_number,
          make,
          model,
          year,
          category,
          subcategory,
          source,
          fitment_evidence,
          condition,
          price,
          quantity,
          reserved_quantity,
          track_inventory,
          warranty_days,
          photo_urls,
          delivery_terms,
          return_terms,
          seller_name,
          seller_contact,
          seller_location,
          status,
          is_available,
          last_verified_date
        ) VALUES (
          v_seller_ids[v_s_pos],
          v_seller_ids[v_s_pos],
          v_ext_key,
          v_part_title,
          v_part_code,
          v_veh ->> 'make',
          v_veh ->> 'model',
          v_veh ->> 'year',
          v_cat_obj ->> 'cat',
          v_sub,
          v_sources[((v_item_idx - 1) % array_length(v_sources, 1)) + 1],
          v_evidences[((v_item_idx - 1) % array_length(v_evidences, 1)) + 1],
          v_conditions[((v_item_idx - 1) % array_length(v_conditions, 1)) + 1],
          v_price,
          v_qty,
          0,
          v_seller_tracked[v_s_pos],
          v_seller_warranty[v_s_pos],
          jsonb_build_array(v_photo_url),
          v_seller_delivery[v_s_pos],
          v_seller_return[v_s_pos],
          v_seller_stores[v_s_pos],
          v_seller_phones[v_s_pos],
          v_seller_locations[v_s_pos],
          'approved',
          true,
          CURRENT_DATE
        )
        ON CONFLICT (seller_id, external_key) WHERE external_key IS NOT NULL
        DO UPDATE SET
          part_name = EXCLUDED.part_name,
          part_number = EXCLUDED.part_number,
          make = EXCLUDED.make,
          model = EXCLUDED.model,
          year = EXCLUDED.year,
          category = EXCLUDED.category,
          subcategory = EXCLUDED.subcategory,
          source = EXCLUDED.source,
          fitment_evidence = EXCLUDED.fitment_evidence,
          condition = EXCLUDED.condition,
          price = EXCLUDED.price,
          quantity = EXCLUDED.quantity,
          track_inventory = EXCLUDED.track_inventory,
          warranty_days = EXCLUDED.warranty_days,
          photo_urls = EXCLUDED.photo_urls,
          delivery_terms = EXCLUDED.delivery_terms,
          return_terms = EXCLUDED.return_terms,
          seller_name = EXCLUDED.seller_name,
          seller_contact = EXCLUDED.seller_contact,
          seller_location = EXCLUDED.seller_location,
          status = 'approved',
          is_available = true,
          updated_at = now();
      END LOOP;
    END LOOP;
  END LOOP;
END
$$;
