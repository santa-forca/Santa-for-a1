# Ordem das migrações SQL do Santa Força

As migrações antigas já foram aplicadas no Supabase do projeto; esta lista é o índice histórico e a ordem segura para um banco novo. Não reaplicar no banco atual sem ler o cabeçalho de cada arquivo (várias são idempotentes, mas a ordem importa).

1. `supabase_setup.sql`
2. `MIGRACAO-2.2.1-TABELAS-AUSENTES.sql`
3. `MIGRACAO-2.2.5-COMPLETA.sql`
4. `MIGRACAO-2.2.6-PERFIS-BIBLIOTECA.sql`
5. `MIGRACAO-SF-224-INCREMENTAL.sql`
6. `MIGRACAO-REALTIME-TABELAS.sql`
7. `MIGRACAO-MODULOS-NUVEM.sql`
8. `MIGRACAO-CHAT-REAL.sql`
9. `MIGRACAO-CAPACIDADE-E-ARQUIVAR.sql`
10. `MIGRACAO-CORRECOES-BASE.sql`
11. `MIGRACAO-CHECKUP-COMPLETO.sql`
12. `MIGRACAO-APAGAR-ATLETA-ARQUIVADO.sql`
13. `MIGRACAO-NOVIDADES.sql` (carteirinha/QR, aniversariantes, patrocinadores, desafios)

Outros SQL no repositório são incrementais/históricos de correções pontuais já absorvidas pelas migrações acima; conferir o cabeçalho de cada um antes de qualquer uso.

**Pendentes de aplicação (check-up de 15/12/2026), nesta ordem:**
1. `MIGRACAO-CHECKUP-COMPLETO.sql`
2. `MIGRACAO-APAGAR-ATLETA-ARQUIVADO.sql` (depois do check-up, porque ele canonicaliza as policies de `athletes`)
3. `MIGRACAO-NOVIDADES.sql` (depois das duas acima; exige `is_sf_admin()`/`sf_owns_athlete()`/`sf_can_read_club()` do check-up)
