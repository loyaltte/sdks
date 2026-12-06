package main

// region sign
import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Signed is what your server hands the app after a customer has logged in to it.
type Signed struct {
	CustomerID string `json:"customerId"`
	Timestamp  int64  `json:"timestamp"`
	Signature  string `json:"signature"`
}

// SignLoyaltteIdentity is the hex HMAC-SHA256, keyed with your identify secret, of "<customerID>:<timestamp>:<installID>".
// Pass timestamp 0 to use the current time. An empty installID gives the older plain form "<customerID>:<timestamp>"
//.
func SignLoyaltteIdentity(identifySecret, customerID, installID string, timestamp int64) (Signed, error) {
	if strings.Contains(installID, ":") {
		return Signed{}, errors.New("installID must not contain ':' (it separates the signed parts)")
	}
	if timestamp == 0 {
		timestamp = time.Now().Unix()
	}
	text := fmt.Sprintf("%s:%d", customerID, timestamp)
	if installID != "" {
		text += ":" + installID
	}
	mac := hmac.New(sha256.New, []byte(identifySecret))
	mac.Write([]byte(text))
	return Signed{CustomerID: customerID, Timestamp: timestamp, Signature: hex.EncodeToString(mac.Sum(nil))}, nil
}

// endregion
