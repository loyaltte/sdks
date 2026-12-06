package main

import (
	"bufio"
	"encoding/base64"
	"fmt"
	"os"
	"strconv"
	"strings"
)

// Driven by scripts/check-samples.mjs: one command per stdin line, one answer per line. Not shown on the site.
func main() {
	in := bufio.NewScanner(os.Stdin)
	in.Buffer(make([]byte, 1<<20), 1<<20)
	for in.Scan() {
		p := strings.Split(in.Text(), "\t")
		switch p[0] {
		case "sign":
			customer, _ := base64.StdEncoding.DecodeString(p[2])
			ts, _ := strconv.ParseInt(p[3], 10, 64)
			install := p[4]
			if install == "-" {
				install = ""
			}
			signed, err := SignLoyaltteIdentity(p[1], string(customer), install, ts)
			if err != nil {
				fmt.Println("REFUSED")
			} else {
				fmt.Println(signed.Signature)
			}
		case "verify":
			header, _ := base64.StdEncoding.DecodeString(p[3])
			body, _ := base64.StdEncoding.DecodeString(p[4])
			now, _ := strconv.ParseInt(p[2], 10, 64)
			fmt.Println(VerifyLoyaltteSignature(p[1], string(header), body, now))
		}
	}
}
