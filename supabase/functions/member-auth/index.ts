import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://al-amin-islamic-organization.netlify.app",
]);
const corsHeaders = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin && allowedOrigins.has(origin) ? origin : "https://al-amin-islamic-organization.netlify.app",
  "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
});
const json = (data: unknown, status = 200, origin: string | null = null) => new Response(JSON.stringify(data), {
  status, headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
});
const phoneDigits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const safeText = (v: unknown, max = 180) => String(v ?? "").trim().slice(0, max);
// Fetch every page so finance totals and historic records never silently stop at 300/500 rows.
async function fetchAllRows(makeQuery: () => any, pageSize = 1000): Promise<{ data: any[]; error: any }> {
  const all: any[] = [];
  for (let offset = 0; offset < 1000000; offset += pageSize) {
    const { data, error } = await makeQuery().range(offset, offset + pageSize - 1);
    if (error) return { data: [], error };
    const page = data ?? [];
    all.push(...page);
    if (page.length < pageSize) return { data: all, error: null };
  }
  return { data: [], error: new Error("Pagination safety limit reached") };
}


Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (origin && !allowedOrigins.has(origin)) return json({ error: "Origin not allowed" }, 403, origin);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (req.method !== "POST") return json({ error: "POST required" }, 405, origin);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) return json({ error: "Backend configuration missing" }, 500);
    const db = createClient(url, serviceKey, { auth: { persistSession: false } });
    const auth = createClient(url, anonKey, { auth: { persistSession: false } });
    const b = await req.json();
    const action = safeText(b.action, 40);
    const identifier = safeText(b.phone ?? b.email, 120);
    const digits = phoneDigits(identifier);
    const email = identifier.includes("@") ? identifier.toLowerCase() : `${digits}@members.alamin.invalid`;

    if (action === "register") {
      const full_name = safeText(b.full_name, 120), father_name = safeText(b.father_name, 120);
      const password = String(b.password ?? "");
      if (full_name.length < 2 || father_name.length < 2 || digits.length < 10 || digits.length > 15 || password.length < 8 || password.length > 72)
        return json({ error: "নাম, পিতার নাম, সঠিক মোবাইল এবং কমপক্ষে ৮ অক্ষরের Password দিন।" }, 400);
      const { data: duplicate, error: duplicateError } = await db.from("member_applications").select("id").eq("phone", digits).in("status", ["pending", "approved"]).maybeSingle();
      if (duplicateError) return json({ error: "আবেদনের তথ্য যাচাই করা যাচ্ছে না। পরে আবার চেষ্টা করুন।" }, 503);
      if (duplicate) return json({ error: "এই নম্বরে আবেদন বা সদস্য অ্যাকাউন্ট আগে থেকেই আছে।" }, 409);
      const { data: created, error: createErr } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name } });
      if (createErr || !created.user) return json({ error: createErr?.message ?? "Account তৈরি হয়নি" }, 400);
      const { error: insertErr } = await db.from("member_applications").insert({ user_id: created.user.id, full_name, father_name, phone: digits, status: "pending" });
      if (insertErr) { await db.auth.admin.deleteUser(created.user.id); return json({ error: "আবেদন জমা হয়নি। নম্বরটি আগে ব্যবহৃত হয়ে থাকতে পারে।" }, 400); }
      return json({ message: "আবেদন জমা হয়েছে। Admin অনুমোদনের পর লগইন করতে পারবেন।" });
    }

    if (action === "login") {
      const password = String(b.password ?? "");
      if ((!identifier.includes("@") && digits.length < 10) || !password) return json({ error: "মোবাইল/ইমেইল ও Password দিন।" }, 400);
      const { data, error } = await auth.auth.signInWithPassword({ email, password });
      if (error || !data.session) return json({ error: "মোবাইল/ইমেইল অথবা Password সঠিক নয়।" }, 401);
      const uid = data.user.id;
      const { data: adminRole } = await db.from("admin_roles").select("role").eq("user_id", uid).maybeSingle();
      if (adminRole && adminRole.role === "main_admin") {
        return json({ session: data.session, profile: { role: adminRole.role, id: uid }, message: "Admin login successful" });
      }
      const { data: profile } = await db.from("member_profiles").select("id,member_id,full_name,phone,status,photo_url,photo_status,password_reset_required").eq("id", uid).maybeSingle();
      if (!profile || profile.status !== "active") {
        await auth.auth.signOut();
        return json({ error: "আপনার আবেদন এখনো অনুমোদিত হয়নি অথবা অ্যাকাউন্ট নিষ্ক্রিয়।" }, 403);
      }
      return json({ session: data.session, profile, must_change_password: profile.password_reset_required === true, message: "Login successful" });
    }

    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Login required" }, 401);
    const { data: authData, error: authErr } = await db.auth.getUser(token);
    if (authErr || !authData.user) return json({ error: "Invalid session" }, 401);
    const actor = authData.user.id;
    const { data: actorRole } = await db.from("admin_roles").select("role").eq("user_id", actor).maybeSingle();
    const role = actorRole?.role ?? "member";
    const isAdmin = role === "main_admin";
    const isMain = isAdmin;
    const { data: actorMember } = await db.from("member_profiles").select("password_reset_required").eq("id", actor).maybeSingle();
    if (actorMember?.password_reset_required === true && action !== "change_password") {
      return json({ error: "নিরাপত্তার জন্য আগে নতুন Password সেট করুন।", must_change_password: true }, 403);
    }

    if (action === "change_password") {
      if (!actorMember || actorRole) return json({ error: "এই Password পরিবর্তন পদ্ধতি শুধু সদস্যদের জন্য।" }, 403);
      const newPassword = String(b.new_password ?? "");
      if (newPassword.length < 10 || newPassword.length > 72) return json({ error: "নতুন Password কমপক্ষে ১০ অক্ষরের হতে হবে।" }, 400);
      const { error: updateError } = await db.auth.admin.updateUserById(actor, { password: newPassword });
      if (updateError) return json({ error: "নতুন Password সংরক্ষণ করা যায়নি।" }, 400);
      const { error: flagError } = await db.from("member_profiles").update({ password_reset_required: false }).eq("id", actor);
      if (flagError) return json({ error: "Password হয়েছে, তবে নিরাপত্তা যাচাই সম্পন্ন হয়নি। Admin-এর সঙ্গে যোগাযোগ করুন।" }, 500);
      await db.rpc("write_audit_log", { p_actor: actor, p_action: "member_password_changed", p_target_type: "member_profiles", p_target_id: actor });
      return json({ message: "নতুন Password সংরক্ষণ হয়েছে। আবার লগইন করুন।" });
    }

    if (action === "admin_reset_member_password") {
      if (!isAdmin) return json({ error: "শুধুমাত্র Main Admin এই কাজ করতে পারবেন।" }, 403);
      const memberId = safeText(b.member_id, 80);
      const tempPassword = String(b.temporary_password ?? "");
      if (!memberId || tempPassword.length < 10 || tempPassword.length > 72) return json({ error: "সদস্য নির্বাচন করুন এবং কমপক্ষে ১০ অক্ষরের Temporary Password দিন।" }, 400);
      const { data: targetProfile, error: targetError } = await db.from("member_profiles").select("id,member_id,status").eq("id", memberId).maybeSingle();
      if (targetError || !targetProfile) return json({ error: "সদস্যের অ্যাকাউন্ট পাওয়া যায়নি।" }, 404);
      const { data: targetAdmin } = await db.from("admin_roles").select("user_id").eq("user_id", memberId).maybeSingle();
      if (targetAdmin) return json({ error: "Admin অ্যাকাউন্ট এই পদ্ধতিতে reset করা যাবে না।" }, 403);
      const { error: flagUpdateError } = await db.from("member_profiles").update({ password_reset_required: true }).eq("id", memberId);
      if (flagUpdateError) return json({ error: "Password reset নিরাপদভাবে প্রস্তুত করা যায়নি; Auth Password পরিবর্তন করা হয়নি।" }, 500);
      const { error: authUpdateError } = await db.auth.admin.updateUserById(memberId, { password: tempPassword });
      if (authUpdateError) {
        const { error: rollbackError } = await db.from("member_profiles").update({ password_reset_required: false }).eq("id", memberId);
        if (rollbackError) return json({ error: "Password reset ব্যর্থ হয়েছে এবং নিরাপত্তা flag পুনরুদ্ধার হয়নি; Main Admin-এর সহায়তা প্রয়োজন।" }, 500);
        return json({ error: "Temporary Password সেট করা যায়নি। আগের Password বহাল আছে।" }, 400);
      }
      await db.rpc("write_audit_log", { p_actor: actor, p_action: "member_password_admin_reset", p_target_type: "member_profiles", p_target_id: memberId });
      return json({ message: "সদস্যের Temporary Password সেট হয়েছে। সদস্যকে নিরাপদভাবে জানিয়ে দিন; পরের লগইনে নতুন Password দিতে হবে।" });
    }

    if (action === "review") {
      if (!isAdmin) return json({ error: "Admin permission required" }, 403);
      const application_id = safeText(b.application_id, 80), decision = b.decision;
      if (!application_id || !["approve", "reject"].includes(decision)) return json({ error: "Invalid review request" }, 400);
      let memberId = "";
      if (decision === "approve") {
        const { data: nextId, error: nextIdError } = await db.rpc("next_member_id");
        if (nextIdError || typeof nextId !== "string" || !/^ALM\d{4,}$/.test(nextId)) {
          return json({ error: "নতুন Member ID তৈরি করা যায়নি। আবার চেষ্টা করুন।" }, 500);
        }
        memberId = nextId;
      }
      const { data, error } = await db.rpc("review_member_application_atomic", {
        p_application_id: application_id,
        p_member_id: memberId,
        p_actor: actor,
        p_decision: decision,
        p_admin_note: safeText(b.admin_note, 500),
      });
      if (error || !data) return json({ error: "আবেদনের সিদ্ধান্ত সম্পন্ন হয়নি; কোনো আংশিক পরিবর্তন সংরক্ষণ করা হয়নি।" }, 400);
      return json({
        message: decision === "approve" ? "সদস্য অনুমোদিত হয়েছে।" : "আবেদন বাতিল করা হয়েছে।",
        member_id: data.member_id ?? null,
      });
    }

    if (action === "member_data") {
      if (isAdmin) return json({ error: "Member account required" }, 403);
      const { data: profile, error: profileError } = await db.from("member_profiles")
        .select("id,member_id,full_name,father_name,phone,status,photo_url,photo_status,joined_at,created_at")
        .eq("id", actor).maybeSingle();
      if (profileError || !profile || profile.status !== "active") {
        return json({ error: "সক্রিয় সদস্য অ্যাকাউন্ট প্রয়োজন।" }, 403);
      }

      const [directoryResult, paymentsResult, settingsResult, receiptsResult] = await Promise.all([
        fetchAllRows(() => db.from("member_directory").select("member_id,full_name,photo_url,status").order("full_name")),
        fetchAllRows(() => db.from("payment_submissions").select("id,amount,payment_month,payment_method,status,created_at,reference_note").eq("member_id", actor).order("created_at", { ascending: false })),
        db.from("org_settings").select("setting_value").eq("setting_key", "monthly_contribution").maybeSingle(),
        fetchAllRows(() => db.from("finance_entries").select("payment_submission_id,receipt_no,amount,entry_date,description").eq("member_profile_id", actor).eq("entry_type", "income").not("payment_submission_id", "is", null).order("entry_date", { ascending: false })),
      ]);

      if (paymentsResult.error || receiptsResult.error) {
        return json({ error: "আপনার পেমেন্ট রেকর্ড লোড করা যায়নি। Admin-কে জানান।" }, 500);
      }

      const directory = await Promise.all((directoryResult.data ?? []).map(async (item) => {
        if (item.photo_url) {
          const { data: signed } = await db.storage.from("member-photos").createSignedUrl(item.photo_url, 300);
          return { ...item, photo_signed_url: signed?.signedUrl ?? null };
        }
        return { ...item, photo_signed_url: null };
      }));

      const paymentById = new Map((paymentsResult.data ?? []).map((p) => [p.id, p]));
      const receipts = (receiptsResult.data ?? []).map((r) => ({
        ...r,
        payment_month: paymentById.get(r.payment_submission_id)?.payment_month ?? null,
      }));

      return json({
        profile,
        directory,
        payments: paymentsResult.data ?? [],
        receipts,
        monthly_contribution: settingsResult.data?.setting_value ?? { amount: 0 },
        directory_available: !directoryResult.error,
      });
    }

    if (action === "admin_data") {
      if (!isAdmin) return json({ error: "Admin permission required" }, 403);
      const [apps, members, payments, finance, settings, adminRows] = await Promise.all([
        fetchAllRows(() => db.from("member_applications").select("id,full_name,father_name,phone,status,created_at,user_id").eq("status", "pending").order("created_at")),
        fetchAllRows(() => db.from("member_profiles").select("id,member_id,full_name,father_name,phone,status,photo_url,photo_status,joined_at,created_at").order("created_at", { ascending: false })),
        fetchAllRows(() => db.from("payment_submissions").select("id,member_id,amount,payment_month,payment_method,proof_file_path,status,created_at,reference_note").order("created_at", { ascending: false })),
        fetchAllRows(() => db.from("finance_entries").select("*").order("entry_date", { ascending: false })),
        db.from("org_settings").select("setting_value").eq("setting_key", "monthly_contribution").maybeSingle(),
        db.from("admin_roles").select("user_id,role,created_at").order("created_at"),
      ]);
      const queryError = apps.error || members.error || payments.error || finance.error || settings.error || adminRows.error;
      if (queryError) return json({ error: "Admin Dashboard-এর সব তথ্য লোড করা যায়নি। আবার চেষ্টা করুন।" }, 500);
      const memberById = new Map((members.data ?? []).map((m) => [m.id, m]));
      const paymentById = new Map((payments.data ?? []).map((p) => [p.id, p]));
      const financeRows = (finance.data ?? []).map((entry) => {
        const member = entry.member_profile_id ? memberById.get(entry.member_profile_id) : null;
        const payment = entry.payment_submission_id ? paymentById.get(entry.payment_submission_id) : null;
        return {
          ...entry,
          member_name: member?.full_name ?? null,
          member_code: member?.member_id ?? null,
          payment_month: payment?.payment_month ?? null,
        };
      });
      return json({ applications: apps.data ?? [], members: members.data ?? [], payments: payments.data ?? [], finance: financeRows, monthly_contribution: settings.data?.setting_value ?? { amount: 0 }, main_admins: adminRows.data ?? [], role });
    }


    if (action === "public_finance") {
      if (isAdmin) { /* Admins may also view the public summary. */ }
      else {
        const { data: member, error: memberError } = await db.from("member_profiles").select("id,status").eq("id", actor).maybeSingle();
        if (memberError || !member || member.status !== "active") return json({ error: "সক্রিয় সদস্য অ্যাকাউন্ট প্রয়োজন।" }, 403);
      }
      const { data: rows, error } = await fetchAllRows(() => db.from("finance_entries").select("entry_type,category,amount,entry_date,description").order("entry_date", { ascending: false }));
      if (error) return json({ error: "সামগ্রিক আয়-ব্যয়ের হিসাব লোড করা যায়নি।" }, 500);
      const entries = rows ?? [];
      const income = entries.filter(x => x.entry_type === "income").reduce((s,x) => s + Number(x.amount || 0), 0);
      const expense = entries.filter(x => x.entry_type === "expense").reduce((s,x) => s + Number(x.amount || 0), 0);
      const publicEntries = entries.map(x => ({
        entry_type: x.entry_type, category: x.category, amount: x.amount, entry_date: x.entry_date,
        description: x.category === "Member contribution" ? "সদস্যদের মাসিক চাঁদা" : x.description
      }));
      return json({ total_income: income, total_expense: expense, balance: income - expense, entries: publicEntries });
    }

    if (action === "admin_member_ledger") {
      if (!isAdmin) return json({ error: "শুধুমাত্র Main Admin সদস্যভিত্তিক হিসাব দেখতে পারবেন।" }, 403);
      const memberId = safeText(b.member_id, 80);
      if (!memberId) return json({ error: "সদস্য নির্বাচন করুন।" }, 400);
      const [profileResult, paymentsResult, financeResult] = await Promise.all([
        db.from("member_profiles").select("id,member_id,full_name,father_name,phone,status,joined_at").eq("id", memberId).maybeSingle(),
        fetchAllRows(() => db.from("payment_submissions").select("id,amount,payment_month,payment_method,status,created_at,reference_note").eq("member_id", memberId).order("payment_month", { ascending: false })),
        fetchAllRows(() => db.from("finance_entries").select("id,entry_type,category,description,amount,entry_date,receipt_no,payment_submission_id").eq("member_profile_id", memberId).order("entry_date", { ascending: false }))
      ]);
      if (profileResult.error || !profileResult.data) return json({ error: "সদস্যের তথ্য পাওয়া যায়নি।" }, 404);
      if (paymentsResult.error || financeResult.error) return json({ error: "সদস্যের হিসাব লোড করা যায়নি।" }, 500);
      const finance = financeResult.data ?? [];
      const approved = finance.filter(x => x.entry_type === "income" && x.payment_submission_id);
      const totalPaid = approved.reduce((s,x) => s + Number(x.amount || 0), 0);
      const pending = (paymentsResult.data ?? []).filter(x => x.status === "pending").reduce((s,x) => s + Number(x.amount || 0), 0);
      const rejected = (paymentsResult.data ?? []).filter(x => x.status === "rejected").reduce((s,x) => s + Number(x.amount || 0), 0);
      return json({ profile: profileResult.data, total_paid: totalPaid, pending_amount: pending, rejected_amount: rejected, payments: paymentsResult.data ?? [], ledger: finance });
    }

    if (action === "submit_payment") {
      if (isAdmin) return json({ error: "Admin should enter a payment from the admin panel." }, 400);
      const amount = Number(b.amount), month = safeText(b.payment_month, 10), method = safeText(b.payment_method, 20), path = safeText(b.proof_file_path, 300);
      if (!Number.isFinite(amount) || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(month) || !path || !path.startsWith(`${actor}/`)) return json({ error: "সঠিক amount, month ও নিজের proof file দিন।" }, 400);
      const { data, error } = await db.from("payment_submissions").insert({ member_id: actor, amount, payment_month: `${month.slice(0,7)}-01`, payment_method: method, proof_file_path: path, status: "pending", reference_note: safeText(b.reference_note, 200) }).select("id").single();
      if (error) return json({ error: "Payment submission হয়নি।" }, 400);
      return json({ message: "পেমেন্ট জমা হয়েছে; Admin অনুমোদনের পর হিসাবভুক্ত হবে।", id: data.id });
    }

    if (action === "review_payment") {
      if (!isAdmin) return json({ error: "Admin permission required" }, 403);
      const id = safeText(b.payment_id, 80), decision = b.decision;
      if (!id || !["approve", "reject"].includes(decision)) return json({ error: "Invalid review" }, 400);
      const { data, error } = await db.rpc("review_payment_atomic", { p_payment_id: id, p_actor: actor, p_decision: decision });
      if (error || !data) return json({ error: "পেমেন্ট অনুমোদন/বাতিল সম্পন্ন হয়নি; কোনো আংশিক হিসাব সংরক্ষণ করা হয়নি।" }, 400);
      return json({ message: decision === "approve" ? "পেমেন্ট অনুমোদিত ও রসিদ তৈরি হয়েছে।" : "পেমেন্ট বাতিল হয়েছে।", receipt_no: data.receipt_no ?? null });
    }

    if (action === "admin_cash_payment" || action === "finance_entry") {
      if (!isAdmin) return json({ error: "শুধুমাত্র ৩ জন Main Admin এই কাজ করতে পারবেন।" }, 403);
      const entryType = action === "admin_cash_payment" ? "income" : b.entry_type;
      const amount = Number(b.amount), category = safeText(b.category, 80), description = safeText(b.description, 250);
      if (!Number.isFinite(amount) || amount <= 0 || !["income","expense"].includes(entryType) || !category || !description) return json({ error: "সঠিক তথ্য দিন।" }, 400);
      const receipt = entryType === "income" ? `ALM-R-${Date.now().toString().slice(-9)}` : null;
      if (action === "admin_cash_payment") {
        const memberId = safeText(b.member_id, 80), month = safeText(b.payment_month, 10);
        if (!memberId || !/^\d{4}-\d{2}$/.test(month)) return json({ error: "সদস্য এবং পেমেন্টের মাস নির্বাচন করুন।" }, 400);
        const { data, error } = await db.rpc("record_cash_payment_atomic", { p_member_id: memberId, p_payment_month: `${month}-01`, p_amount: amount, p_description: description, p_actor: actor });
        if (error || !data) return json({ error: "Cash payment ও হিসাব একসঙ্গে সংরক্ষণ হয়নি।" }, 400);
        return json({ message: "Cash payment ও হিসাব সংরক্ষণ হয়েছে।", receipt_no: data.receipt_no });
      }
      const { error } = await db.from("finance_entries").insert({ entry_type: entryType, category, description, amount, entry_date: safeText(b.entry_date,10) || new Date().toISOString().slice(0,10), receipt_no: receipt, created_by: actor });
      if (error) return json({ error: "হিসাব এন্ট্রি হয়নি।" }, 400);
      await db.rpc("write_audit_log", { p_actor: actor, p_action: `${entryType}_created`, p_target_type: "finance_entries", p_target_id: receipt ?? "expense" });
      return json({ message: "হিসাব সংরক্ষণ হয়েছে।", receipt_no: receipt });
    }

    if (action === "add_main_admin") {
      if (!isMain) return json({ error: "শুধুমাত্র বর্তমান Main Admin নতুন Main Admin যোগ করতে পারবেন।" }, 403);
      const newUserId = safeText(b.user_id, 80);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(newUserId)) return json({ error: "সঠিক Auth User UUID দিন।" }, 400);
      const { data: target, error: targetErr } = await db.auth.admin.getUserById(newUserId);
      if (targetErr || !target.user) return json({ error: "এই UUID-এর Auth account পাওয়া যায়নি। আগে Auth > Users থেকে account তৈরি করুন।" }, 404);
      const { data: added, error: addErr } = await db.rpc('add_main_admin_atomic', { p_actor: actor, p_new_user_id: newUserId });
      if (addErr || !added) return json({ error: 'Main Admin যোগ করা যায়নি। সম্ভবত তিনটি আসন পূর্ণ, অথবা account আগে থেকেই যুক্ত।' }, 400);
      return json({ message: 'নতুন Main Admin সফলভাবে যোগ হয়েছে।' });
    }

    if (action === "member_status") {
      if (!isMain) return json({ error: "শুধুমাত্র Main Admin সদস্যের status বদলাতে পারবেন।" }, 403);
      const id = safeText(b.member_id,80), status = b.status;
      if (!id || !["active","inactive"].includes(status)) return json({ error: "Invalid member status" }, 400);
      const { error } = await db.from("member_profiles").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) return json({ error: "Status update হয়নি।" }, 400);
      await db.rpc("write_audit_log", { p_actor: actor, p_action: `member_${status}`, p_target_type: "member_profiles", p_target_id: id });
      return json({ message: "সদস্যের status পরিবর্তন হয়েছে।" });
    }

    if (action === "set_monthly_contribution") {
      if (!isMain) return json({ error: "শুধুমাত্র Main Admin এই সেটিং পরিবর্তন করতে পারবেন।" }, 403);
      const amount = Number(b.amount);
      if (!Number.isFinite(amount) || amount < 0) return json({ error: "সঠিক amount দিন।" }, 400);
      const { error } = await db.from("org_settings").upsert({ setting_key: "monthly_contribution", setting_value: { amount, note: safeText(b.note, 200) }, updated_by: actor, updated_at: new Date().toISOString() });
      if (error) return json({ error: "Setting update হয়নি।" }, 400);
      return json({ message: "মাসিক চাঁদার সেটিং সংরক্ষণ হয়েছে।" });
    }

    if (action === "photo_update") {
      if (isAdmin) return json({ error: "সদস্য অ্যাকাউন্ট প্রয়োজন।" }, 403);
      const path = safeText(b.photo_path, 300);
      if (!path || !path.startsWith(`${actor}/`) || !/\.(jpg|jpeg|png|webp)$/i.test(path)) return json({ error: "নিজের JPG, PNG বা WEBP ছবি নির্বাচন করুন।" }, 400);
      const { error } = await db.from("member_profiles").update({ photo_path: path, photo_url: path, photo_status: "pending", updated_at: new Date().toISOString() }).eq("id", actor);
      if (error) return json({ error: "ছবি সংরক্ষণ হয়নি।" }, 400);
      await db.rpc("write_audit_log", { p_actor: actor, p_action: "member_photo_submitted", p_target_type: "member_profiles", p_target_id: actor });
      return json({ message: "ছবি জমা হয়েছে। Admin অনুমোদনের পর Directory-তে দেখা যাবে।" });
    }

    if (action === "photo_review") {
      if (!isAdmin) return json({ error: "Admin permission required" }, 403);
      const id = safeText(b.member_id,80), decision = b.decision;
      if (!id || !["approved","rejected"].includes(decision)) return json({ error: "Invalid photo review" }, 400);
      const { error } = await db.from("member_profiles").update({ photo_status: decision, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) return json({ error: "Photo review হয়নি।" }, 400);
      await db.rpc("write_audit_log", { p_actor: actor, p_action: `photo_${decision}`, p_target_type: "member_profiles", p_target_id: id });
      return json({ message: "ছবির review সম্পন্ন হয়েছে।" });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (_e) {
    return json({ error: "Server error. Input যাচাই করে আবার চেষ্টা করুন।" }, 500);
  }
});