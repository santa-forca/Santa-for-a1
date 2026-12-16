# E-mail de recuperação de senha — Santa Força

O aplicativo já tem tela própria de "Esqueci minha senha" e tela de
"Digitar nova senha / Confirmar nova senha / Restaurar senha".
O texto abaixo é para colar no painel do Supabase, quando for mexer
nele: **Authentication > Emails (Email Templates) > Reset Password**.
Remetente em **Authentication > SMTP Settings**: nome `Santa Força`,
e-mail = o Gmail autenticado no SMTP (com Gmail pessoal o remetente
precisa ser a própria conta; não dá para inventar outro endereço).

## Assunto

```
Redefina sua senha do Santa Força
```

## Corpo (HTML)

```html
<div style="font-family: Arial, Helvetica, sans-serif; font-size: 16px; line-height: 1.5; color: #222222; max-width: 560px; margin: 0 auto; padding: 24px;">
  <h2 style="font-size: 20px; margin: 0 0 16px;">Santa Força</h2>
  <p>Olá,</p>
  <p>Recebemos um pedido para redefinir a senha da conta <strong>{{ .Email }}</strong> no Santa Força.</p>
  <p>Toque no botão abaixo para criar uma nova senha:</p>
  <p style="margin: 24px 0;">
    <a href="{{ .ConfirmationURL }}" style="background-color: #c80011; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 6px; display: inline-block;">Restaurar minha senha</a>
  </p>
  <p>Se o botão não funcionar, copie e cole este link no navegador:</p>
  <p style="word-break: break-all; font-size: 14px;"><a href="{{ .ConfirmationURL }}">{{ .ConfirmationURL }}</a></p>
  <p>O link é temporário e só pode ser usado uma vez. Se ele expirar, volte ao aplicativo e toque em "Esqueci minha senha" para receber um novo.</p>
  <p>Se você não pediu a redefinição, ignore este e-mail: sua senha continua a mesma.</p>
  <p style="margin-top: 24px;">Equipe Santa Força</p>
</div>
```

Use sempre `{{ .ConfirmationURL }}`: é ele que carrega o token de
recuperação. Trocar por `{{ .SiteURL }}` quebra a troca de senha.

## Se cair no spam (sem custo)

Código e template sozinhos **não garantem** caixa de entrada usando
Gmail pessoal: o link aponta para o domínio do Supabase e não há
SPF/DKIM/DMARC de domínio próprio para compensar. O que melhora de
verdade, conta a conta:

1. Abrir a mensagem em Spam e tocar em **Não é spam**.
2. Adicionar o Gmail remetente aos contatos, com o nome Santa Força.
3. Opcional no Gmail do computador: filtro do remetente com
   "Nunca enviar para spam".
4. Não pedir vários links seguidos para testar: rajada piora a
   reputação e bate nos limites do Gmail pessoal.

A tela de sucesso do aplicativo já orienta os itens 1 e 2.
Correção definitiva futura: domínio próprio + provedor transacional
com SPF/DKIM/DMARC.
