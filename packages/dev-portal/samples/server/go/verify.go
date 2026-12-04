package main

// region verify
import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"strings"
)

// VerifyLoyaltteSignature checks a webhook. header is Loyaltte-Signature ("t=<unix time>,v1=<hex>[,v1=<hex>]"),
// rawBody the request body exactly as received, now the current unix time in seconds.
func VerifyLoyaltteSignature(secret, header string, rawBody []byte, now int64) bool {
	var t int64
	var haveT bool
	var candidates []string
	for _, piece := range strings.Split(header, ",") {
		key, value, _ := strings.Cut(strings.TrimSpace(piece), "=")
		switch key {
		case "t":
			if n, err := strconv.ParseInt(value, 10, 64); err == nil {
				t, haveT = n, true
			}
		case "v1":
			candidates = append(candidates, value)
		}
	}
	if !haveT || now-t > 300 || t-now > 300 { // missing, or more than five minutes off: a replay
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(t, 10) + "."))
	mac.Write(rawBody)
	expected := mac.Sum(nil)
	for _, c := range candidates { // either, during a rotation
		if got, err := hex.DecodeString(c); err == nil && hmac.Equal(got, expected) {
			return true
		}
	}
	return false
}

// endregion
