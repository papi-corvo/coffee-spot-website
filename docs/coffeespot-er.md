# coffeespot.db — ER diagram

20 tables, 1 view(s), 10 index(es), 0 trigger(s), 20 foreign key(s).
Generated 2026-12-03T17:00:29.966Z by scripts/er-diagram.js from C:\Users\User\Pictures\IT LIFE\VISUAL STUDIO CODE\Online Shopping Cart System\data\coffeespot.db.

Preview: open this file and press Ctrl+Shift+V. Picture: [coffeespot-er.svg](coffeespot-er.svg).

```mermaid
erDiagram
  delivery_addresses {
    INTEGER order_id PK, FK
    TEXT full_name
    TEXT phone
    TEXT street
    TEXT barangay
    TEXT city
    TEXT notes
  }
  login_lockouts {
    TEXT account_key PK
    INTEGER failures
    TEXT locked_until
    TEXT updated_at
  }
  menu_items {
    INTEGER id PK
    TEXT slug UK
    TEXT name
    TEXT category
    TEXT group_name
    TEXT image
    TEXT description
    INTEGER active
    INTEGER sort_order
    TEXT ingredients
    TEXT deleted_at
  }
  menu_options {
    INTEGER id PK
    INTEGER item_id FK
    TEXT group_name
    TEXT kind
    TEXT label
    INTEGER price_centavos
    INTEGER is_default
    INTEGER sort_order
  }
  menu_variants {
    INTEGER id PK
    INTEGER item_id FK
    TEXT code
    TEXT label
    INTEGER price_centavos
    INTEGER sort_order
  }
  online_payments {
    INTEGER id PK
    INTEGER order_id FK
    TEXT provider
    TEXT provider_ref UK
    TEXT method
    INTEGER amount_centavos
    TEXT qr_code
    TEXT status
    TEXT expires_at
    TEXT paid_at
    TEXT created_at
  }
  order_discounts {
    INTEGER order_id PK, FK
    TEXT type
    INTEGER rate_bps
    INTEGER amount_centavos
    TEXT id_number
    TEXT name_on_id
  }
  order_item_options {
    INTEGER id PK
    INTEGER order_item_id FK
    TEXT name
    INTEGER price_centavos
  }
  order_items {
    INTEGER id PK
    INTEGER order_id FK
    INTEGER menu_item_id FK
    TEXT name
    TEXT size
    INTEGER unit_price_centavos
    INTEGER quantity
  }
  orders {
    INTEGER id PK
    TEXT code UK
    TEXT status
    TEXT channel
    TEXT order_type
    TEXT receiver_name
    TEXT phone
    TEXT pay_pref
    TEXT note
    TEXT created_at
    TEXT updated_at
  }
  payment_provider_refs {
    INTEGER id PK
    INTEGER order_id FK
    INTEGER payment_id FK
    TEXT provider
    TEXT ref_kind
    TEXT ref_value
    TEXT status
    TEXT environment
    TEXT created_at
    TEXT confirmed_at
  }
  payment_sequences {
    INTEGER year PK
    INTEGER last_number
  }
  payments {
    INTEGER id PK
    INTEGER order_id FK, UK
    TEXT method
    INTEGER amount_centavos
    INTEGER tendered_centavos
    INTEGER change_centavos
    TEXT reference_no
    INTEGER staff_id FK
    TEXT paid_at
  }
  receipt_sequences {
    INTEGER year PK
    INTEGER last_number
  }
  receipts {
    INTEGER id PK
    TEXT receipt_no UK
    INTEGER order_id FK, UK
    TEXT issued_at
    INTEGER issued_by FK
    INTEGER subtotal_centavos
    INTEGER discount_centavos
    INTEGER total_centavos
    TEXT snapshot_json
    INTEGER reprint_count
    TEXT voided_at
    TEXT void_reason
  }
  refunds {
    INTEGER id PK
    INTEGER order_id FK, UK
    INTEGER payment_id FK
    INTEGER amount_centavos
    TEXT reason
    INTEGER staff_id FK
    TEXT created_at
    TEXT hidden_at
    INTEGER hidden_by FK
  }
  schema_migrations {
    TEXT name PK
    TEXT checksum
    TEXT applied_at
  }
  settings {
    TEXT key PK
    TEXT value
  }
  staff {
    INTEGER id PK
    TEXT name
    TEXT role
    TEXT auth_user_id UK
    INTEGER active
    TEXT created_at
    TEXT employee_code UK
    TEXT pin_hash
    TEXT email UK
    TEXT password_hash
  }
  status_history {
    INTEGER id PK
    INTEGER order_id FK
    TEXT from_status
    TEXT to_status
    INTEGER staff_id FK
    TEXT reason
    TEXT created_at
  }
  orders ||--o| delivery_addresses : "order_id"
  menu_items ||--o{ menu_options : "item_id"
  menu_items ||--o{ menu_variants : "item_id"
  orders ||--o{ online_payments : "order_id"
  orders ||--o| order_discounts : "order_id"
  order_items ||--o{ order_item_options : "order_item_id"
  menu_items ||--o{ order_items : "menu_item_id"
  orders ||--o{ order_items : "order_id"
  orders ||--o{ payment_provider_refs : "order_id"
  payments ||--o{ payment_provider_refs : "payment_id"
  orders ||--o| payments : "order_id"
  staff ||--o{ payments : "staff_id"
  orders ||--o| receipts : "order_id"
  staff ||--o{ receipts : "issued_by"
  orders ||--o| refunds : "order_id"
  payments ||--o{ refunds : "payment_id"
  staff ||--o{ refunds : "hidden_by"
  staff ||--o{ refunds : "staff_id"
  orders ||--o{ status_history : "order_id"
  staff ||--o{ status_history : "staff_id"
```

## Tables

| Table | Rows | Columns |
| --- | ---: | ---: |
| delivery_addresses | 0 | 7 |
| login_lockouts | 0 | 4 |
| menu_items | 70 | 11 |
| menu_options | 15 | 8 |
| menu_variants | 113 | 6 |
| online_payments | 7 | 11 |
| order_discounts | 0 | 6 |
| order_item_options | 0 | 4 |
| order_items | 13 | 7 |
| orders | 9 | 11 |
| payment_provider_refs | 14 | 10 |
| payment_sequences | 1 | 2 |
| payments | 9 | 9 |
| receipt_sequences | 1 | 2 |
| receipts | 9 | 12 |
| refunds | 3 | 9 |
| schema_migrations | 10 | 3 |
| settings | 10 | 2 |
| staff | 5 | 10 |
| status_history | 33 | 7 |
