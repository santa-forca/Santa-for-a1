# DOCUMENTO HISTÓRICO — NÃO É PENDÊNCIA

Decisão do dono (14/12/2026): **sem Firebase/push com o app fechado**. Os atletas são avisados pelo WhatsApp para abrir o app, onde avisos, lembretes e mensagens ficam no sininho/chat. Este arquivo fica só como registro da análise antiga; não implementar sem nova ordem do dono.

---

# Push com o app fechado (pendente — precisa do dono)

Hoje avisos/treinos/chat chegam em tempo real **com o app aberto** (Supabase
Realtime). Notificação com o app fechado exige Firebase Cloud Messaging (FCM):

1. O dono cria um projeto gratuito no Firebase Console e registra o app Android
   (pacote do Santa Força), baixando o `google-services.json`.
2. Adicionar o plugin de push do Capacitor e registrar o token FCM de cada
   aparelho numa tabela `device_tokens` no Supabase (RLS do próprio usuário).
3. Um disparo no servidor (Supabase Edge Function ou webhook) envia o push via
   FCM quando um aviso/treino/mensagem é publicado.

Nada disso foi implementado ainda para não fingir funcionamento: sem o projeto
Firebase do dono, não há push real. Custo: plano gratuito do Firebase atende o
volume do projeto.
