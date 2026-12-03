import { revalidatePath } from 'next/cache';
import { Badge, Empty } from '@/components/ui';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

interface FoodRow {
  id: string;
  name: string;
  name_zh: string | null;
  category: string;
  cuisine: string | null;
  region: string | null;
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
  fiber_per_100g: number;
  is_verified: boolean;
  is_user_created: boolean;
}

async function toggleVerify(formData: FormData) {
  'use server';
  const supabase = createSupabaseServerClient();
  const id = String(formData.get('id') ?? '');
  const next = formData.get('next') === 'true';
  if (!id) return;
  await supabase.from('food_database').update({ is_verified: next }).eq('id', id);
  revalidatePath('/foods');
}

async function addFood(formData: FormData) {
  'use server';
  const supabase = createSupabaseServerClient();
  const name = String(formData.get('name') ?? '').trim();
  const nameZh = String(formData.get('name_zh') ?? '').trim();
  const category = String(formData.get('category') ?? 'other').trim();
  const kcal = Number(formData.get('kcal') ?? 0);
  if (!name || !(kcal >= 0)) return;

  await supabase.from('food_database').insert({
    name,
    name_zh: nameZh || null,
    category: category || 'other',
    kcal_per_100g: kcal,
    protein_per_100g: Number(formData.get('protein') ?? 0),
    carbs_per_100g: Number(formData.get('carbs') ?? 0),
    fat_per_100g: Number(formData.get('fat') ?? 0),
    fiber_per_100g: Number(formData.get('fiber') ?? 0),
    is_verified: true,
  });
  revalidatePath('/foods');
}

export default async function FoodsPage({
  searchParams,
}: {
  searchParams: { q?: string };
}) {
  const supabase = createSupabaseServerClient();
  const q = searchParams.q?.trim() ?? '';

  let query = supabase
    .from('food_database')
    .select(
      'id,name,name_zh,category,cuisine,region,kcal_per_100g,protein_per_100g,carbs_per_100g,fat_per_100g,fiber_per_100g,is_verified,is_user_created',
    )
    .order('created_at', { ascending: false })
    .limit(60);

  if (q) query = query.or(`name.ilike.%${q}%,name_zh.ilike.%${q}%`);

  const { data, error } = await query;
  const rows = (data ?? []) as FoodRow[];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">食物数据库</h1>
          <p className="page-sub">用户端只读；下架或核验操作仅管理员可执行</p>
        </div>
        <form action="/foods" method="get" style={{ display: 'flex', gap: 8 }}>
          <input className="input" name="q" defaultValue={q} placeholder="搜索食物" style={{ width: 220 }} />
          <button className="btn" type="submit">
            搜索
          </button>
        </form>
      </div>

      <details className="card" style={{ marginBottom: 14 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13.5 }}>新增食物条目</summary>
        <form action={addFood} className="stack" style={{ marginTop: 14 }}>
          <div className="grid grid-3">
            <input className="input" name="name" placeholder="名称（英文）" required />
            <input className="input" name="name_zh" placeholder="名称（中文）" />
            <input className="input" name="category" placeholder="分类，如 grain / meat" />
          </div>
          <div className="grid grid-3">
            <input className="input" name="kcal" type="number" step="0.1" placeholder="kcal / 100g" required />
            <input className="input" name="protein" type="number" step="0.1" placeholder="蛋白质 g" />
            <input className="input" name="carbs" type="number" step="0.1" placeholder="碳水 g" />
          </div>
          <div className="grid grid-3">
            <input className="input" name="fat" type="number" step="0.1" placeholder="脂肪 g" />
            <input className="input" name="fiber" type="number" step="0.1" placeholder="纤维 g" />
            <button className="btn btn-primary" type="submit">
              保存并核验
            </button>
          </div>
        </form>
      </details>

      {error ? (
        <div className="notice">读取失败：{error.message}</div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <table>
            <thead>
              <tr>
                <th>食物</th>
                <th>分类</th>
                <th>kcal/100g</th>
                <th>P / C / F</th>
                <th>来源</th>
                <th>状态</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <Empty text="没有匹配的食物" />
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.name_zh ?? row.name}</strong>
                      {row.name_zh ? <div className="muted">{row.name}</div> : null}
                    </td>
                    <td>
                      {row.category}
                      {row.cuisine ? <span className="muted"> · {row.cuisine}</span> : null}
                    </td>
                    <td>{Number(row.kcal_per_100g).toFixed(0)}</td>
                    <td className="muted">
                      {Number(row.protein_per_100g).toFixed(1)} / {Number(row.carbs_per_100g).toFixed(1)} /{' '}
                      {Number(row.fat_per_100g).toFixed(1)}
                    </td>
                    <td>{row.is_user_created ? '用户创建' : '官方'}</td>
                    <td>
                      <Badge tone={row.is_verified ? 'ok' : 'warn'}>
                        {row.is_verified ? '已核验' : '待核验'}
                      </Badge>
                    </td>
                    <td>
                      <form action={toggleVerify}>
                        <input type="hidden" name="id" value={row.id} />
                        <input type="hidden" name="next" value={String(!row.is_verified)} />
                        <button className="btn" type="submit" style={{ padding: '5px 10px', fontSize: 12 }}>
                          {row.is_verified ? '取消核验' : '核验'}
                        </button>
                      </form>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
