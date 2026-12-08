import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

test('overview uses active interest memberships and retains imported-text fallback', async () => {
  const source = readFileSync(new URL('../src/lib/memberFields.ts', import.meta.url), 'utf8');
  const js = transpileModule(source, { compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022 } }).outputText;
  const { getInterestGroupNames } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
  const group = (name, membership_status, group_type = 'interest') => ({ membership_status, groups: { name, group_type } });
  assert.equal(getInterestGroupNames({
    interest_groups: 'Old name',
    member_groups: [group('Choir', 'Active'), group('Band', 'Active'), group('Past group', 'Inactive'), group('Family', 'Active', 'family')],
  }), 'Choir, Band');
  assert.equal(getInterestGroupNames({ interest_groups: 'Imported group', member_groups: [] }), 'Imported group');
  assert.equal(getInterestGroupNames({ interest_groups: 'Old name', member_groups: [group('Old name', 'Inactive')] }), '');
});

test('member create and update save PCG joining date and estimated flags', async () => {
  const source = readFileSync(new URL('../src/lib/queries/members.ts', import.meta.url), 'utf8');
  const js = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } }).outputText;
  const writes = [];
  const supabase = {
    from(table) {
      const builder = {
        select() { return this; },
        eq() { return this; },
        in() { return this; },
        delete() { return this; },
        insert(payload) { if (table === 'members') writes.push(payload); return this; },
        update(payload) { if (table === 'members') writes.push(payload); return this; },
        single() { return Promise.resolve({ data: { id: 'member-id' }, error: null }); },
        then(resolve, reject) { return Promise.resolve({ data: table === 'member_groups' ? [] : null, error: null }).then(resolve, reject); },
      };
      return builder;
    },
  };
  const exports = {};
  runInNewContext(js, {
    exports,
    require(name) {
      if (name === '../supabaseClient') return { supabase };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  const input = new Proxy({
    first_name: 'Test', surname: 'Member', sex: 'Female', interest_group_ids: [],
    date_joined_new_life: '2020-01-02', date_joined_new_life_is_estimated: true,
    date_joined_pcg: '2010-03-04', date_joined_pcg_is_estimated: true,
  }, { get: (target, key) => key in target ? target[key] : '' });
  await exports.createMember(input);
  await exports.updateMember('member-id', input);
  for (const payload of writes) {
    assert.equal(payload.date_joined_pcg, '2010-03-04');
    assert.equal(payload.date_joined_pcg_is_estimated, true);
    assert.equal(payload.date_joined_new_life_is_estimated, true);
  }
  assert.equal(writes.length, 2);

  input.date_joined_pcg = '';
  input.date_joined_pcg_is_estimated = false;
  await exports.updateMember('member-id', input);
  assert.equal(writes[2].date_joined_pcg, null);
  assert.equal(writes[2].date_joined_pcg_is_estimated, false);
});
