# region bill
curl -X POST https://api.loyaltte.com/v1/bills \
  -H "Authorization: Bearer $LOYALTTE_API_KEY" \
  -H "Idempotency-Key: BLR-IND-000482" \
  -H "Content-Type: application/json" \
  -d '{
    "store_id": "8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f",
    "bill_number": "BLR-IND-000482",
    "amount": "4200.00",
    "customer": { "phone": "9876543210" },
    "items": [{ "name": "Cotton bedsheet set", "sku": "KV-BS-118", "amount": "4200.00", "quantity": 1 }]
  }'
# endregion
