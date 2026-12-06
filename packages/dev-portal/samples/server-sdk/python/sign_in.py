# region sign-in
import os
import re

from flask import Flask, jsonify, request, session
from loyaltte import sign_identity

app = Flask(__name__)


@app.post("/loyaltte/sign-in")
def loyaltte_sign_in():
    customer_id = session.get("customer_id")  # YOUR login: never trust an id sent by the app
    if not customer_id:
        return "", 401

    install_id = (request.get_json(silent=True) or {}).get("installId", "")  # the SDK's install id
    if not re.fullmatch(r"[A-Za-z0-9._:-]{8,128}", str(install_id)):
        return "", 400

    signed = sign_identity(
        os.environ["LOYALTTE_IDENTIFY_SECRET"],  # lps_…, from Settings › App push
        customer_id,
        install_id,  # the signature then works for that install only
    )
    response = jsonify(signed)  # {"customer_id", "timestamp", "signature", "bind"}
    response.headers["Cache-Control"] = "no-store"
    return response
# endregion
