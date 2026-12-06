# region client
import os

from loyaltte import Loyaltte

# One client for the whole process. It keeps nothing but the key.
client = Loyaltte(os.environ["LOYALTTE_SECRET_KEY"])
# endregion
