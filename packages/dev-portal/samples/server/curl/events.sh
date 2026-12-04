# region events
curl -X POST https://api.loyaltte.com/v1/events \
  -H "Authorization: Bearer $LOYALTTE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "events": [{
      "id": "evt_01HZX3K9",
      "type": "product_viewed",
      "occurred_at": "2026-11-16T12:58:10+05:30",
      "customer": { "phone": "9876543210" },
      "properties": { "product_id": "KV-BS-118", "price": 4200, "currency": "INR" }
    }]
  }'
# endregion
