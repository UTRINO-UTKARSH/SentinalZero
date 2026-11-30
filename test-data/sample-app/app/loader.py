import yaml
import requests


def load_wallet_config(path):
    # wallet config files can be uploaded by operators
    with open(path) as f:
        return yaml.load(f)


def fetch_policy(url):
    return requests.get(url, timeout=10).json()
